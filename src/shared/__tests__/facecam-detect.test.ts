import { describe, expect, it } from 'vitest'
import {
  cropAroundFace,
  decodeFaces,
  detectFacecam,
  fillModelInput,
  findCameraBox,
  groupFaces,
  getSampleTimes,
  remainingScanRegions,
  suppressOverlaps,
  FACE_INPUT_SIZE,
  FACE_STRIDES,
  type FaceHit,
  type GrayFrame
} from '../facecam-detect'

const W = 640
const H = 360
const FRAMES = 12

/** Repeatable pseudo-random numbers so the tests never flake */
function makeRandom(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

interface SceneOptions {
  cam?: { x: number; y: number; w: number; h: number }
  /** Additional moving rectangular boxes (for competing-box or minimap tests) */
  extraCams?: { x: number; y: number; w: number; h: number }[]
  /** Static bright picture, like an agent portrait or HUD panel */
  portrait?: { x: number; y: number; w: number; h: number }
}

/** Game area changes every frame; each camera is a mostly still box with a moving patch inside. */
function makeFrames({ cam, extraCams = [], portrait }: SceneOptions): GrayFrame[] {
  const rnd = makeRandom(7)
  const cams = [...(cam ? [cam] : []), ...extraCams]
  return Array.from({ length: FRAMES }, () => {
    const data = new Uint8Array(W * H)
    const base = 40 + rnd() * 60
    // The blocks shift every frame: a fixed grid would leave permanent edges no real game has
    const ox = Math.floor(rnd() * 16)
    const oy = Math.floor(rnd() * 16)
    const blocks = Float32Array.from({ length: 50 * 30 }, () => base + rnd() * 60)
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        data[y * W + x] = blocks[((y + oy) >> 4) * 50 + ((x + ox) >> 4)]
      }
    }
    const shift = Math.floor(rnd() * 10)
    for (const box of cams) {
      const patchW = Math.max(8, Math.round(box.w * 0.25))
      const patchH = Math.max(8, Math.round(box.h * 0.35))
      for (let y = box.y; y < box.y + box.h; y++) {
        for (let x = box.x; x < box.x + box.w; x++) {
          const moving =
            Math.abs(x - (box.x + box.w / 2) - shift) < patchW &&
            Math.abs(y - (box.y + box.h / 2)) < patchH
          data[y * W + x] = moving ? 150 + rnd() * 40 : 215 + (x % 3)
        }
      }
    }
    if (portrait) {
      for (let y = portrait.y; y < portrait.y + portrait.h; y++) {
        for (let x = portrait.x; x < portrait.x + portrait.w; x++) data[y * W + x] = 180
      }
    }
    return { width: W, height: H, data }
  })
}

const px = (x: number, y: number, w: number, h: number, score = 0.8): FaceHit => ({
  score,
  rect: { x: x / W, y: y / H, w: w / W, h: h / H }
})

const CAM = { x: 20, y: 220, w: 180, h: 110 }
const camFace = (): FaceHit => px(CAM.x + CAM.w / 2 - 14, CAM.y + CAM.h / 2 - 18, 28, 36)
const everyFrame = (make: (i: number) => FaceHit[]): FaceHit[][] =>
  Array.from({ length: FRAMES }, (_, i) => make(i))

describe('facecam detection', () => {
  it('finds the camera border around a webcam face', () => {
    const found = detectFacecam(everyFrame(() => [camFace()]), makeFrames({ cam: CAM }), W, H)
    expect(found?.hasBorder).toBe(true)
    expect(found?.source).toBe('face')
    expect(Math.abs(found!.rect.x * W - CAM.x)).toBeLessThanOrEqual(2)
    expect(Math.abs(found!.rect.y * H - CAM.y)).toBeLessThanOrEqual(2)
    expect(Math.abs(found!.rect.w * W - CAM.w)).toBeLessThanOrEqual(3)
    expect(Math.abs(found!.rect.h * H - CAM.h)).toBeLessThanOrEqual(3)
  })

  it('finds a camera that sits flush in the corner of the frame', () => {
    const cam = { x: 0, y: 0, w: 170, h: 100 }
    const face = px(71, 32, 28, 36)
    const found = detectFacecam(everyFrame(() => [face]), makeFrames({ cam }), W, H)
    expect(found?.hasBorder).toBe(true)
    expect(found!.rect.x * W).toBeLessThanOrEqual(2)
    expect(found!.rect.y * H).toBeLessThanOrEqual(2)
    expect(Math.abs(found!.rect.w * W - cam.w)).toBeLessThanOrEqual(3)
    expect(Math.abs(found!.rect.h * H - cam.h)).toBeLessThanOrEqual(3)
  })

  it('still works when the face is missed in most frames', () => {
    const hits = everyFrame((i) => (i % 3 === 0 ? [camFace()] : []))
    expect(detectFacecam(hits, makeFrames({ cam: CAM }), W, H)?.source).toBe('face')
    const tooFew = everyFrame((i) => (i < 2 ? [camFace()] : []))
    // With too few face hits, the face path misses and falls back to the moving box
    expect(detectFacecam(tooFew, makeFrames({ cam: CAM }), W, H)?.source).toBe('box')
    expect(detectFacecam(tooFew, makeFrames({}), W, H)).toBeNull()
  })

  it('ignores static HUD portraits, even large ones', () => {
    const portrait = { x: 500, y: 20, w: 40, h: 50 }
    const hits = everyFrame(() => [px(500, 20, 40, 50)])
    expect(detectFacecam(hits, makeFrames({ portrait }), W, H)).toBeNull()
    const small = everyFrame(() => [px(170, 14, 12, 14)])
    expect(detectFacecam(small, makeFrames({}), W, H)).toBeNull()
  })

  it('ignores game faces that move around or stand in the middle', () => {
    const moving = everyFrame((i) => [px(30 + i * 45, 60 + (i % 4) * 60, 30, 38)])
    expect(detectFacecam(moving, makeFrames({}), W, H)).toBeNull()
    const centered = everyFrame(() => [px(305, 160, 30, 38)])
    expect(detectFacecam(centered, makeFrames({}), W, H)).toBeNull()
  })

  it('refuses to guess between two equally good cameras, and handles no faces at all', () => {
    const two = everyFrame(() => [px(40, 60, 30, 38), px(560, 60, 30, 38)])
    expect(detectFacecam(two, makeFrames({}), W, H)).toBeNull()
    expect(detectFacecam(everyFrame(() => []), makeFrames({}), W, H)).toBeNull()
    expect(detectFacecam([], [], W, H)).toBeNull()
  })

  it('crops around the face when no border is visible', () => {
    const found = detectFacecam(everyFrame(() => [px(40, 260, 30, 38)]), makeFrames({}), W, H)
    expect(found?.hasBorder).toBe(false)
    const { rect } = found!
    expect(rect.x).toBeGreaterThanOrEqual(0)
    expect(rect.x + rect.w).toBeLessThanOrEqual(1)
    expect(rect.y + rect.h).toBeLessThanOrEqual(1)
  })

  it('merges the same face seen in several scan regions', () => {
    expect(suppressOverlaps([px(10, 10, 30, 40), px(11, 11, 30, 40, 0.6)])).toHaveLength(1)
    expect(groupFaces(everyFrame(() => [px(10, 10, 30, 40), px(12, 11, 30, 40, 0.5)]))).toHaveLength(1)
  })
})

describe('handcam box fallback', () => {
  const noFaces = everyFrame(() => [])

  it('finds a moving handcam box when no face is visible', () => {
    const found = detectFacecam(noFaces, makeFrames({ cam: CAM }), W, H)
    expect(found?.source).toBe('box')
    expect(found?.hasBorder).toBe(true)
    expect(found?.face).toBeUndefined()
    expect(Math.abs(found!.rect.x * W - CAM.x)).toBeLessThanOrEqual(2)
    expect(Math.abs(found!.rect.y * H - CAM.y)).toBeLessThanOrEqual(2)
    expect(Math.abs(found!.rect.w * W - CAM.w)).toBeLessThanOrEqual(3)
    expect(Math.abs(found!.rect.h * H - CAM.h)).toBeLessThanOrEqual(3)
  })

  it('ignores a static HUD panel with no internal motion', () => {
    const panel = { x: 20, y: 220, w: 180, h: 110 }
    expect(findCameraBox(makeFrames({ portrait: panel }))).toBeNull()
    expect(detectFacecam(noFaces, makeFrames({ portrait: panel }), W, H)).toBeNull()
  })

  it('ignores a compact square minimap-like box in the corner', () => {
    const minimap = { x: 16, y: 16, w: 96, h: 96 }
    expect(findCameraBox(makeFrames({ cam: minimap }))).toBeNull()
    expect(detectFacecam(noFaces, makeFrames({ cam: minimap }), W, H)).toBeNull()
  })

  it('returns nothing when two distinct moving boxes compete closely', () => {
    const first = { x: 20, y: 220, w: 180, h: 110 }
    const second = { x: 440, y: 20, w: 180, h: 110 }
    expect(findCameraBox(makeFrames({ cam: first, extraCams: [second] }))).toBeNull()
    expect(detectFacecam(noFaces, makeFrames({ cam: first, extraCams: [second] }), W, H)).toBeNull()
  })

  it('returns nothing when there is no camera box in the clip', () => {
    expect(findCameraBox(makeFrames({}))).toBeNull()
    expect(detectFacecam(noFaces, makeFrames({}), W, H)).toBeNull()
  })
})

describe('facecam geometry', () => {
  it('keeps face crops inside the frame on ultrawide sources', () => {
    const r = cropAroundFace({ x: 0.97, y: 0.9, w: 0.03, h: 0.1 }, 1720, 720)
    expect(r.x + r.w).toBeLessThanOrEqual(1)
    expect(r.y + r.h).toBeLessThanOrEqual(1)
  })

  it('maps model coordinates in a corner region back to the full frame', () => {
    const outputs: Record<string, { data: Float32Array }> = {}
    for (const stride of FACE_STRIDES) {
      const n = FACE_INPUT_SIZE / stride
      outputs[`cls_${stride}`] = { data: new Float32Array(n * n) }
      outputs[`obj_${stride}`] = { data: new Float32Array(n * n) }
      outputs[`bbox_${stride}`] = { data: new Float32Array(n * n * 4) }
    }
    const idx = 5 * 40 + 10 // stride 16, column 10, row 5: center (160, 80), box 16x16
    outputs.cls_16.data[idx] = 0.9
    outputs.obj_16.data[idx] = 0.9
    const region = { x: 0.4, y: 0.4, w: 0.6, h: 0.6 }
    const input = new Float32Array(3 * FACE_INPUT_SIZE * FACE_INPUT_SIZE)
    const scale = fillModelInput(input, new Uint8Array(1280 * 720 * 3).fill(100), 1280, 720, region)
    expect(scale).toBeCloseTo(640 / 768, 5)
    expect(input[0]).toBeCloseTo(100, 3)
    expect(input[FACE_INPUT_SIZE * FACE_INPUT_SIZE - 1]).toBe(0)
    const [hit] = decodeFaces(outputs, 1280, 720, region, scale)
    expect(hit.rect.x + hit.rect.w / 2).toBeCloseTo(0.4 + 160 / scale / 1280, 5)
    expect(hit.rect.y + hit.rect.h / 2).toBeCloseTo(0.4 + 80 / scale / 720, 5)
  })

  it('keeps all corners until a new face cannot reach the minimum frame count', () => {
    const empty = everyFrame(() => [])
    expect(remainingScanRegions(empty.slice(0, 8), FRAMES)).toHaveLength(5)
    expect(remainingScanRegions(empty.slice(0, 9), FRAMES)).toHaveLength(0)
    const sparse = empty.slice(0, 9)
    sparse[7] = [camFace()]
    expect(remainingScanRegions(sparse, FRAMES)).toEqual([
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0, y: 0.4, w: 0.6, h: 0.6 }
    ])
    sparse[8] = [px(530, 20, 32, 36)]
    expect(remainingScanRegions(sparse, FRAMES)).toHaveLength(3)
  })

  it('samples away from the first and last moments', () => {
    const times = getSampleTimes(60)
    expect(times).toHaveLength(12)
    expect(times[0]).toBeGreaterThan(1)
    expect(times[11]).toBeLessThan(59)
  })
})
