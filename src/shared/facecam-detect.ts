import type { FacecamDetection, NormalizedRect } from './types'
import { clamp } from './layout'

/**
 * Pure facecam-finding logic: decodes the YuNet face model's output, groups faces that stay in one
 * place across frames, rejects static HUD portraits, and looks for the camera overlay's border.
 * No I/O here, so every rule can be unit tested on synthetic frames.
 */

/** YuNet's input is a fixed square. */
export const FACE_INPUT_SIZE = 640
export const FACE_SAMPLE_COUNT = 12
export const FACE_STRIDES = [8, 16, 32] as const

const FACE_SCORE_MIN = 0.45
const NMS_IOU = 0.3
const GROUP_MIN_FRAME_SHARE = 0.3
const FACE_HEIGHT_MIN = 0.05
const FACE_HEIGHT_MAX = 0.45
/** A camera overlay sits toward an edge; the player's own character sits in the middle. */
const EDGE_ZONE = 0.3
/** Mean gray-level change between samples. Measured: static portraits 0.7-0.8, real webcams 3.5-25. */
const MOTION_MIN = 2
const BORDERLESS_FACE_MAX = 0.2
/** A runner-up this close to the best group means we can't tell which one is the camera. */
const AMBIGUOUS_RATIO = 0.75

export interface FaceHit {
  score: number
  /** Normalized to the full frame */
  rect: NormalizedRect
}

export interface FaceGroup {
  /** Median face box */
  rect: NormalizedRect
  frameShare: number
  meanScore: number
  /** Standard deviation of the center, in face sizes */
  jitter: number
}

export interface GrayFrame {
  width: number
  height: number
  data: Uint8Array
}

export type FacecamResult = FacecamDetection

/** Evenly spread sample times that avoid the very first and last moments. */
export function getSampleTimes(durationSec: number, count = FACE_SAMPLE_COUNT): number[] {
  const safe = Math.max(0.1, durationSec)
  return Array.from({ length: count }, (_, i) => ((i + 0.5) / count) * safe)
}

/** Whole frame plus four overlapping corners, where small webcam faces get enough pixels. */
export function getScanRegions(): NormalizedRect[] {
  const s = 0.6
  return [
    { x: 0, y: 0, w: 1, h: 1 },
    { x: 0, y: 0, w: s, h: s },
    { x: 1 - s, y: 0, w: s, h: s },
    { x: 0, y: 1 - s, w: s, h: s },
    { x: 1 - s, y: 1 - s, w: s, h: s }
  ]
}

/**
 * Once fewer than 30% of frames remain, a new face cannot qualify by itself.
 * Revisit every corner near a previous hit, including overlapping scan regions.
 */
export function remainingScanRegions(hits: FaceHit[][], total: number): NormalizedRect[] {
  const regions = getScanRegions()
  if (total - hits.length >= total * GROUP_MIN_FRAME_SHARE) return regions
  const candidates = hits.flat()
  if (!candidates.length) return []
  return regions.filter((region) =>
    candidates.some(({ rect }) =>
      rect.x - rect.w < region.x + region.w && rect.x + 2 * rect.w > region.x &&
      rect.y - rect.h < region.y + region.h && rect.y + 2 * rect.h > region.y
    )
  )
}

export function rectIou(a: NormalizedRect, b: NormalizedRect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  if (w <= 0 || h <= 0) return 0
  const inter = w * h
  return inter / (a.w * a.h + b.w * b.h - inter)
}

export function suppressOverlaps(hits: FaceHit[]): FaceHit[] {
  const kept: FaceHit[] = []
  for (const hit of [...hits].sort((a, b) => b.score - a.score)) {
    if (kept.every((k) => rectIou(k.rect, hit.rect) < NMS_IOU)) kept.push(hit)
  }
  return kept
}

/**
 * Crops a region of a packed BGR frame into YuNet's planar BGR float input. The region keeps its
 * aspect and is anchored top-left; the rest stays black. Returns input pixels per source pixel.
 */
export function fillModelInput(
  out: Float32Array,
  bgr: Uint8Array,
  frameW: number,
  frameH: number,
  region: NormalizedRect
): number {
  const size = FACE_INPUT_SIZE
  out.fill(0)
  const rx = region.x * frameW
  const ry = region.y * frameH
  const rw = region.w * frameW
  const rh = region.h * frameH
  const scale = size / Math.max(rw, rh)
  const outW = Math.min(size, Math.round(rw * scale))
  const outH = Math.min(size, Math.round(rh * scale))
  const plane = size * size
  for (let y = 0; y < outH; y++) {
    const sy = clamp(ry + (y + 0.5) / scale - 0.5, 0, frameH - 1)
    const y0 = Math.floor(sy)
    const y1 = Math.min(frameH - 1, y0 + 1)
    const fy = sy - y0
    for (let x = 0; x < outW; x++) {
      const sx = clamp(rx + (x + 0.5) / scale - 0.5, 0, frameW - 1)
      const x0 = Math.floor(sx)
      const x1 = Math.min(frameW - 1, x0 + 1)
      const fx = sx - x0
      const a = (y0 * frameW + x0) * 3
      const b = (y0 * frameW + x1) * 3
      const c = (y1 * frameW + x0) * 3
      const d = (y1 * frameW + x1) * 3
      const o = y * size + x
      for (let ch = 0; ch < 3; ch++) {
        const top = bgr[a + ch] * (1 - fx) + bgr[b + ch] * fx
        const bot = bgr[c + ch] * (1 - fx) + bgr[d + ch] * fx
        out[ch * plane + o] = top * (1 - fy) + bot * fy
      }
    }
  }
  return scale
}

export type YunetOutputs = Record<string, { data: ArrayLike<number> }>

/** Decodes YuNet's three detection grids into face boxes normalized to the full frame. */
export function decodeFaces(
  outputs: YunetOutputs,
  frameW: number,
  frameH: number,
  region: NormalizedRect,
  scale: number
): FaceHit[] {
  const hits: FaceHit[] = []
  for (const stride of FACE_STRIDES) {
    const n = FACE_INPUT_SIZE / stride
    const cls = outputs[`cls_${stride}`].data
    const obj = outputs[`obj_${stride}`].data
    const bbox = outputs[`bbox_${stride}`].data
    for (let i = 0; i < n * n; i++) {
      const score = Math.sqrt(clamp(cls[i], 0, 1) * clamp(obj[i], 0, 1))
      if (!(score >= FACE_SCORE_MIN)) continue
      const cx = ((i % n) + bbox[i * 4]) * stride
      const cy = (Math.floor(i / n) + bbox[i * 4 + 1]) * stride
      const w = Math.exp(bbox[i * 4 + 2]) * stride
      const h = Math.exp(bbox[i * 4 + 3]) * stride
      hits.push({
        score,
        rect: {
          x: region.x + (cx - w / 2) / scale / frameW,
          y: region.y + (cy - h / 2) / scale / frameH,
          w: w / scale / frameW,
          h: h / scale / frameH
        }
      })
    }
  }
  return hits
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function std(values: number[]): number {
  const mean = values.reduce((s, v) => s + v, 0) / Math.max(1, values.length)
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, values.length))
}

/** Groups faces that appear in about the same place and size in different frames. */
export function groupFaces(hitsByFrame: FaceHit[][]): FaceGroup[] {
  type Entry = { frame: number; hit: FaceHit }
  const all: Entry[] = hitsByFrame
    .flatMap((hits, frame) => suppressOverlaps(hits).map((hit) => ({ frame, hit })))
    .sort((a, b) => b.hit.score - a.hit.score)

  const groups: Entry[][] = []
  for (const entry of all) {
    const r = entry.hit.rect
    const target = groups.find((g) => {
      if (g.some((e) => e.frame === entry.frame)) return false
      const seed = g[0].hit.rect
      const ratio = r.h / seed.h
      return (
        ratio > 0.55 &&
        ratio < 1.8 &&
        Math.abs(r.x + r.w / 2 - seed.x - seed.w / 2) < seed.w * 1.2 &&
        Math.abs(r.y + r.h / 2 - seed.y - seed.h / 2) < seed.h
      )
    })
    if (target) target.push(entry)
    else groups.push([entry])
  }

  return groups.map((g) => {
    const rects = g.map((e) => e.hit.rect)
    const w = median(rects.map((r) => r.w))
    const h = median(rects.map((r) => r.h))
    const cxs = rects.map((r) => r.x + r.w / 2)
    const cys = rects.map((r) => r.y + r.h / 2)
    return {
      rect: { x: median(cxs) - w / 2, y: median(cys) - h / 2, w, h },
      frameShare: g.length / Math.max(1, hitsByFrame.length),
      meanScore: g.reduce((s, e) => s + e.hit.score, 0) / g.length,
      jitter: Math.max(std(cxs) / w, std(cys) / h)
    }
  })
}

/** Average gray-level change inside a box between consecutive sample frames. */
export function measureMotion(frames: GrayFrame[], rect: NormalizedRect): number {
  if (frames.length < 2) return 0
  const { width, height } = frames[0]
  const x0 = clamp(Math.floor(rect.x * width), 0, width - 1)
  const x1 = clamp(Math.ceil((rect.x + rect.w) * width), x0 + 1, width)
  const y0 = clamp(Math.floor(rect.y * height), 0, height - 1)
  const y1 = clamp(Math.ceil((rect.y + rect.h) * height), y0 + 1, height)
  let sum = 0
  let count = 0
  for (let f = 1; f < frames.length; f++) {
    const a = frames[f - 1].data
    const b = frames[f].data
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        sum += Math.abs(a[y * width + x] - b[y * width + x])
        count++
      }
    }
  }
  return count ? sum / count : 0
}

/** Picks the face group that behaves like a webcam, or null when none or several do. */
export function pickFacecamGroup(groups: FaceGroup[], frames: GrayFrame[]): FaceGroup | null {
  const ranked = groups
    .filter((g) => {
      const cx = g.rect.x + g.rect.w / 2
      const cy = g.rect.y + g.rect.h / 2
      const nearEdge =
        cx < EDGE_ZONE || cx > 1 - EDGE_ZONE || cy < EDGE_ZONE || cy > 1 - EDGE_ZONE
      return (
        g.frameShare >= GROUP_MIN_FRAME_SHARE &&
        g.rect.h >= FACE_HEIGHT_MIN &&
        g.rect.h <= FACE_HEIGHT_MAX &&
        g.jitter < 0.5 &&
        nearEdge &&
        measureMotion(frames, g.rect) >= MOTION_MIN
      )
    })
    .map((group) => ({ group, score: group.frameShare * group.meanScore }))
    .sort((a, b) => b.score - a.score)
  if (ranked.length === 0) return null
  if (ranked.length > 1 && ranked[1].score > ranked[0].score * AMBIGUOUS_RATIO) return null
  return ranked[0].group
}

const LINE_CANDIDATES = 10
const STRETCHES = 6
const BORDER_MEAN_MIN = 0.5
const BORDER_SIDE_MIN = 0.35
/** Gray-level step that counts as a full-strength edge */
const EDGE_FULL_STEP = 14

/** Box-search fallback thresholds (tuned on spike clips; kept suggestion-only until validated on unseen clips) */
const BOX_AREA_MIN = 0.015
const BOX_SCORE_MIN = 2.25
/** Whole-box gray-level motion floor: static HUD panels measure <= 0.7, weakest real camera 1.4 */
const BOX_MOTION_MIN = 1.0
/** Runner-up box within this score gap of the winner makes the clip ambiguous */
const BOX_CLEAR_MARGIN = 0.25
/** Reject compact near-square corner boxes that match typical game minimaps */
const BOX_SQUARE_MIN = 0.85
const BOX_SQUARE_MAX = 1.18
const BOX_MINIMAP_AREA_MAX = 0.06
const BOX_ANCHOR_XS = [0.06, 0.14, 0.22, 0.5, 0.78, 0.86, 0.94] as const
const BOX_ANCHOR_YS = [0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9] as const

export interface EdgeMap {
  width: number
  height: number
  vert: (x: number, t: number, b: number) => number
  horz: (y: number, l: number, r: number) => number
}

export interface CameraBoxCandidate {
  rect: NormalizedRect
  score: number
  motion: number
}

/**
 * Computes the temporal-median straight-edge map once per clip so border searches around one face
 * or many fallback anchors reuse the same prefix sums.
 */
export function buildEdgeMap(frames: GrayFrame[]): EdgeMap | null {
  if (frames.length < 3) return null
  const { width: W, height: H } = frames[0]
  const n = frames.length
  const gx = new Float32Array(W * H)
  const gy = new Float32Array(W * H)
  const bufX = new Uint8Array(n)
  const bufY = new Uint8Array(n)
  for (let y = 1; y < H; y++) {
    for (let x = 1; x < W; x++) {
      const i = y * W + x
      for (let f = 0; f < n; f++) {
        const d = frames[f].data
        bufX[f] = Math.abs(d[i] - d[i - 1])
        bufY[f] = Math.abs(d[i] - d[i - W])
      }
      bufX.sort()
      bufY.sort()
      gx[i] = Math.min(1, bufX[n >> 1] / EDGE_FULL_STEP)
      gy[i] = Math.min(1, bufY[n >> 1] / EDGE_FULL_STEP)
    }
  }
  // Prefix sums along each line, taking the stronger of the line and its neighbor (scaled edges are soft)
  const px = new Float32Array((H + 1) * W)
  const py = new Float32Array(H * (W + 1))
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      px[(y + 1) * W + x] = px[y * W + x] + Math.max(gx[i], x + 1 < W ? gx[i + 1] : 0)
      py[y * (W + 1) + x + 1] = py[y * (W + 1) + x] + Math.max(gy[i], y + 1 < H ? gy[i + W] : 0)
    }
  }
  const vert = (x: number, t: number, b: number): number =>
    x <= 1 || x >= W - 1 ? 1 : (px[b * W + x] - px[t * W + x]) / Math.max(1, b - t)
  const horz = (y: number, l: number, r: number): number =>
    y <= 1 || y >= H - 1 ? 1 : (py[y * (W + 1) + r] - py[y * (W + 1) + l]) / Math.max(1, r - l)
  return { width: W, height: H, vert, horz }
}

function findBorderAroundAnchor(
  map: EdgeMap,
  anchor: NormalizedRect
): { score: number; rect: NormalizedRect } | null {
  const { width: W, height: H, vert, horz } = map
  const fx0 = Math.round(clamp(anchor.x, 0, 1) * W)
  const fx1 = Math.round(clamp(anchor.x + anchor.w, 0, 1) * W)
  const fy0 = Math.round(clamp(anchor.y, 0, 1) * H)
  const fy1 = Math.round(clamp(anchor.y + anchor.h, 0, 1) * H)
  const maxW = Math.round(0.45 * W)
  const maxH = Math.round(0.6 * H)

  const strongest = (
    from: number,
    to: number,
    frameEdge: number,
    support: (p: number) => number
  ): number[] => {
    const found: { p: number; s: number }[] = []
    for (let p = from; p <= to; p++) {
      if (p > 1 && p < (frameEdge || Infinity) - 1) found.push({ p, s: support(p) })
    }
    const best = found
      .sort((a, b) => b.s - a.s)
      .slice(0, LINE_CANDIDATES)
      .map((c) => c.p)
    return from <= frameEdge && frameEdge <= to ? [...best, frameEdge] : best
  }
  const lefts = strongest(Math.max(0, fx1 - maxW), fx0, 0, (x) => vert(x, fy0, fy1))
  const rights = strongest(fx1, Math.min(W, fx0 + maxW), W, (x) => vert(x, fy0, fy1))
  const tops = strongest(Math.max(0, fy1 - maxH), fy0, 0, (y) => horz(y, fx0, fx1))
  const bottoms = strongest(fy1, Math.min(H, fy0 + maxH), H, (y) => horz(y, fx0, fx1))

  const weakestStretch = (l: number, t: number, r: number, b: number): number => {
    let sum = 0
    let sides = 0
    const addSide = (from: number, to: number, support: (a: number, z: number) => number): void => {
      let low = 1
      for (let q = 0; q < STRETCHES; q++) {
        const a = Math.round(from + ((to - from) * q) / STRETCHES)
        const z = Math.round(from + ((to - from) * (q + 1)) / STRETCHES)
        low = Math.min(low, support(a, z))
      }
      sum += low
      sides++
    }
    if (l > 1) addSide(t, b, (a, z) => vert(l, a, z))
    if (r < W - 1) addSide(t, b, (a, z) => vert(r, a, z))
    if (t > 1) addSide(l, r, (a, z) => horz(t, a, z))
    if (b < H - 1) addSide(l, r, (a, z) => horz(b, a, z))
    return sides ? sum / sides : 0
  }

  let best: { score: number; rect: NormalizedRect } | null = null
  for (const l of lefts) {
    for (const r of rights) {
      const w = r - l
      if (w < 0.1 * W || w > maxW) continue
      for (const t of tops) {
        for (const b of bottoms) {
          const h = b - t
          const aspect = w / Math.max(1, h)
          if (aspect < 0.6 || aspect > 2.4) continue
          const faceShare = (fy1 - fy0) / h
          if (faceShare < 0.12 || faceShare > 0.9) continue
          const real: number[] = []
          if (l > 1) real.push(vert(l, t, b))
          if (r < W - 1) real.push(vert(r, t, b))
          if (t > 1) real.push(horz(t, l, r))
          if (b < H - 1) real.push(horz(b, l, r))
          if (real.length < 2) continue
          const min = Math.min(...real)
          const mean = real.reduce((sum, s) => sum + s, 0) / real.length
          if (min < BORDER_SIDE_MIN || mean < BORDER_MEAN_MIN) continue
          // A box that overshoots onto another straight line has no edge along its last stretch
          const weakest = weakestStretch(l, t, r, b)
          const score = mean + min + weakest
          if (!best || score > best.score) {
            best = { score, rect: { x: l / W, y: t / H, w: w / W, h: h / H } }
          }
        }
      }
    }
  }
  return best
}

/**
 * Finds the overlay's rectangular border: straight edges around the face that persist while the
 * game changes. Sides on the frame's own edge count as found. Returns null when nothing is clear.
 */
export function findCameraBorder(
  frames: GrayFrame[],
  face: NormalizedRect,
  edgeMap?: EdgeMap | null
): NormalizedRect | null {
  const map = edgeMap ?? buildEdgeMap(frames)
  if (!map) return null
  return findBorderAroundAnchor(map, face)?.rect ?? null
}

function rectOverlapMin(a: NormalizedRect, b: NormalizedRect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  if (w <= 0 || h <= 0) return 0
  const minArea = Math.min(a.w * a.h, b.w * b.h)
  return minArea > 0 ? (w * h) / minArea : 0
}

/**
 * Fallback search for cameras without a visible face (such as handcams): looks around the frame
 * edges for one clear moving rectangle whose straight border stays fixed across samples.
 */
export function findCameraBox(
  frames: GrayFrame[],
  edgeMap?: EdgeMap | null
): CameraBoxCandidate | null {
  const map = edgeMap ?? buildEdgeMap(frames)
  if (!map) return null

  const raw: CameraBoxCandidate[] = []
  const motionCache = new Map<string, number>()

  for (const cx of BOX_ANCHOR_XS) {
    for (const cy of BOX_ANCHOR_YS) {
      if (cx === 0.5 && cy > 0.2 && cy < 0.8) continue
      const found = findBorderAroundAnchor(map, {
        x: cx - 0.03,
        y: cy - 0.04,
        w: 0.06,
        h: 0.08
      })
      if (!found || found.score < BOX_SCORE_MIN) continue
      const { rect, score } = found
      const area = rect.w * rect.h
      if (area < BOX_AREA_MIN) continue

      const rcx = rect.x + rect.w / 2
      const rcy = rect.y + rect.h / 2
      const nearEdge =
        rcx < EDGE_ZONE || rcx > 1 - EDGE_ZONE || rcy < EDGE_ZONE || rcy > 1 - EDGE_ZONE
      if (!nearEdge) continue

      const pixelAspect = (rect.w * map.width) / Math.max(1, rect.h * map.height)
      if (
        pixelAspect >= BOX_SQUARE_MIN &&
        pixelAspect <= BOX_SQUARE_MAX &&
        area <= BOX_MINIMAP_AREA_MAX
      ) {
        continue
      }

      const key = `${Math.round(rect.x * map.width)},${Math.round(rect.y * map.height)},${Math.round(rect.w * map.width)},${Math.round(rect.h * map.height)}`
      let motion = motionCache.get(key)
      if (motion === undefined) {
        motion = measureMotion(frames, rect)
        motionCache.set(key, motion)
      }
      if (motion < BOX_MOTION_MIN) continue

      raw.push({ rect, score, motion })
    }
  }

  if (raw.length === 0) return null

  // Merge duplicate hits and nested interior rectangles so one camera never ties with itself
  const sorted = raw.sort((a, b) => b.score - a.score || b.rect.w * b.rect.h - a.rect.w * a.rect.h)
  const kept: CameraBoxCandidate[] = []
  for (const cand of sorted) {
    if (
      kept.every((k) => rectIou(k.rect, cand.rect) < 0.3 && rectOverlapMin(k.rect, cand.rect) < 0.5)
    ) {
      kept.push(cand)
    }
  }

  if (kept.length === 0) return null
  if (kept.length > 1 && kept[1].score >= kept[0].score - BOX_CLEAR_MARGIN) return null
  return kept[0]
}

/** Head-and-shoulders crop for cameras with no visible border (for example a cut-out background). */
export function cropAroundFace(
  face: NormalizedRect,
  frameW: number,
  frameH: number
): NormalizedRect {
  const h = Math.min(1, face.h * 2.4)
  const w = Math.min(1, (h * frameH * (16 / 9)) / frameW)
  return {
    x: clamp(face.x + face.w / 2 - w / 2, 0, 1 - w),
    y: clamp(face.y + face.h * 0.65 - h / 2, 0, 1 - h),
    w,
    h
  }
}

export function detectFacecam(
  hitsByFrame: FaceHit[][],
  frames: GrayFrame[],
  frameW: number,
  frameH: number
): FacecamResult | null {
  const edgeMap = buildEdgeMap(frames)
  const group = pickFacecamGroup(groupFaces(hitsByFrame), frames)
  if (group) {
    const border = findCameraBorder(frames, group.rect, edgeMap)
    // A large borderless face is ordinary camera footage, not an overlay
    if (!border && group.rect.h > BORDERLESS_FACE_MAX) return null
    return {
      rect: border ?? cropAroundFace(group.rect, frameW, frameH),
      face: group.rect,
      hasBorder: border !== null,
      source: 'face'
    }
  }
  const box = findCameraBox(frames, edgeMap)
  if (!box) return null
  return {
    rect: box.rect,
    hasBorder: true,
    source: 'box'
  }
}
