import type { AudioMixEntry, AudioTrackAnalysis, AudioTrackInfo } from './types'

export interface CrossCorrelationResult {
  peakAbs: number
  zScore: number
  bestLagMs: number
  isContained: boolean
}

export interface PairwiseCorrelation {
  masterIndex: number
  stemIndex: number
  peakAbs: number
  zScore: number
  isContained: boolean
}

/**
 * Parses a standard 16-bit PCM mono WAV buffer into normalized [-1..1] Float32 samples.
 */
export function decodePcm16Wav(wavBytes: Uint8Array): { samples: Float32Array; sampleRate: number } {
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength)
  if (wavBytes.byteLength < 44) {
    return { samples: new Float32Array(0), sampleRate: 16000 }
  }

  let sampleRate = 16000
  let dataOffset = 44
  let dataSize = wavBytes.byteLength - 44

  let offset = 12
  while (offset + 8 <= wavBytes.byteLength) {
    const id =
      String.fromCharCode(wavBytes[offset]) +
      String.fromCharCode(wavBytes[offset + 1]) +
      String.fromCharCode(wavBytes[offset + 2]) +
      String.fromCharCode(wavBytes[offset + 3])
    const chunkSize = view.getUint32(offset + 4, true)
    if (id === 'fmt ' && offset + 16 <= wavBytes.byteLength) {
      sampleRate = view.getUint32(offset + 12, true) || 16000
    } else if (id === 'data') {
      dataOffset = offset + 8
      dataSize = Math.min(chunkSize, wavBytes.byteLength - dataOffset)
      break
    }
    offset += 8 + chunkSize + (chunkSize % 2)
  }

  const sampleCount = Math.floor(dataSize / 2)
  const samples = new Float32Array(sampleCount)
  for (let i = 0; i < sampleCount; i++) {
    samples[i] = view.getInt16(dataOffset + i * 2, true) / 32768
  }
  return { samples, sampleRate }
}

function downsampleMono(pcm: Float32Array, sampleRate: number, targetRate = 4000): {
  data: Float32Array
  rate: number
} {
  if (sampleRate <= targetRate || pcm.length === 0) {
    return { data: pcm, rate: sampleRate }
  }
  const factor = Math.max(1, Math.round(sampleRate / targetRate))
  const outLen = Math.floor(pcm.length / factor)
  const out = new Float32Array(outLen)
  for (let i = 0; i < outLen; i++) {
    let sum = 0
    const base = i * factor
    for (let j = 0; j < factor; j++) {
      sum += pcm[base + j]
    }
    out[i] = sum / factor
  }
  return { data: out, rate: sampleRate / factor }
}

/**
 * Peak-to-noise-floor cross-correlation across [-maxLagMs, +maxLagMs].
 * Uses |r(lag)| so phase-inverted routing is still detected, and z-score against
 * the off-peak correlation floor so a mic stem mixed -12 dB under loud gameplay is still caught.
 */
export function computeCrossCorrelationSnr(
  masterPcm: Float32Array,
  stemPcm: Float32Array,
  sampleRate: number,
  maxLagMs = 50
): CrossCorrelationResult {
  const len = Math.min(masterPcm.length, stemPcm.length)
  if (len < 256 || sampleRate <= 0) {
    return { peakAbs: 0, zScore: 0, bestLagMs: 0, isContained: false }
  }

  const dsMaster = downsampleMono(masterPcm.subarray(0, len), sampleRate, 4000)
  const dsStem = downsampleMono(stemPcm.subarray(0, len), sampleRate, 4000)
  const rate = dsMaster.rate
  const n = Math.min(dsMaster.data.length, dsStem.data.length)
  const maxLag = Math.max(4, Math.round((maxLagMs / 1000) * rate))

  if (n <= maxLag * 2 + 64) {
    return { peakAbs: 0, zScore: 0, bestLagMs: 0, isContained: false }
  }

  // Select active stem blocks (250 ms each, up to 20s) so silent pauses don't wash out correlation
  const blockSize = Math.max(128, Math.round(rate * 0.25))
  const blockStarts: number[] = []
  const blockRms: number[] = []
  let maxBlockRms = 0

  for (let start = maxLag; start + blockSize <= n - maxLag; start += blockSize) {
    let sumSq = 0
    for (let i = 0; i < blockSize; i++) {
      const v = dsStem.data[start + i]
      sumSq += v * v
    }
    const rms = Math.sqrt(sumSq / blockSize)
    blockStarts.push(start)
    blockRms.push(rms)
    if (rms > maxBlockRms) maxBlockRms = rms
  }

  if (maxBlockRms < 0.002) {
    return { peakAbs: 0, zScore: 0, bestLagMs: 0, isContained: false }
  }

  const activeThreshold = Math.max(0.004, maxBlockRms * 0.15)
  const activeStarts: number[] = []
  const maxActiveBlocks = 80 // 20 seconds
  for (let b = 0; b < blockStarts.length && activeStarts.length < maxActiveBlocks; b++) {
    if (blockRms[b] >= activeThreshold) {
      activeStarts.push(blockStarts[b])
    }
  }
  if (activeStarts.length === 0) {
    return { peakAbs: 0, zScore: 0, bestLagMs: 0, isContained: false }
  }

  // Precompute stem energy across active blocks
  let stemEnergy = 0
  for (const start of activeStarts) {
    for (let i = 0; i < blockSize; i++) {
      const s = dsStem.data[start + i]
      stemEnergy += s * s
    }
  }
  if (stemEnergy < 1e-9) {
    return { peakAbs: 0, zScore: 0, bestLagMs: 0, isContained: false }
  }

  const lagCount = maxLag * 2 + 1
  const absCorrs = new Float64Array(lagCount)
  let peakAbs = 0
  let bestLagIdx = maxLag

  for (let idx = 0; idx < lagCount; idx++) {
    const lag = idx - maxLag
    let dot = 0
    let masterEnergy = 0

    for (const start of activeStarts) {
      const mStart = start + lag
      for (let i = 0; i < blockSize; i++) {
        const m = dsMaster.data[mStart + i]
        const s = dsStem.data[start + i]
        dot += m * s
        masterEnergy += m * m
      }
    }

    const denom = Math.sqrt(masterEnergy * stemEnergy)
    const rAbs = denom > 1e-9 ? Math.abs(dot / denom) : 0
    absCorrs[idx] = rAbs
    if (rAbs > peakAbs) {
      peakAbs = rAbs
      bestLagIdx = idx
    }
  }

  // Compute noise floor mean and std excluding a +/-10-sample main lobe around the peak
  const exclusionRadius = Math.max(8, Math.round(rate * 0.003))
  let noiseSum = 0
  let noiseCount = 0
  for (let i = 0; i < lagCount; i++) {
    if (Math.abs(i - bestLagIdx) <= exclusionRadius) continue
    noiseSum += absCorrs[i]
    noiseCount++
  }

  const noiseMean = noiseCount > 0 ? noiseSum / noiseCount : 0
  let varSum = 0
  for (let i = 0; i < lagCount; i++) {
    if (Math.abs(i - bestLagIdx) <= exclusionRadius) continue
    const d = absCorrs[i] - noiseMean
    varSum += d * d
  }
  const noiseStd = noiseCount > 1 ? Math.sqrt(varSum / (noiseCount - 1)) : 0
  const zScore = noiseStd > 1e-6 ? (peakAbs - noiseMean) / noiseStd : peakAbs > 0.5 ? 20 : 0

  const bestLagMs = ((bestLagIdx - maxLag) / rate) * 1000
  const isContained = (zScore >= 6.0 && peakAbs >= 0.12) || peakAbs >= 0.85

  return {
    peakAbs,
    zScore,
    bestLagMs,
    isContained
  }
}

/**
 * Lightweight fallback speech-activity ratio [0..1] when Silero VAD isn't downloaded yet.
 * Evaluates 20 ms frames for RMS above noise floor combined with human-voice zero-crossing rates.
 */
export function estimateSpeechActivityHeuristic(pcm: Float32Array, sampleRate: number): number {
  if (pcm.length === 0 || sampleRate <= 0) return 0
  const frameLen = Math.max(64, Math.round(sampleRate * 0.02))
  const frameCount = Math.floor(pcm.length / frameLen)
  if (frameCount === 0) return 0

  const rmsList = new Float32Array(frameCount)
  const zcrList = new Float32Array(frameCount)
  let maxRms = 0

  for (let f = 0; f < frameCount; f++) {
    const base = f * frameLen
    let sumSq = 0
    let crossings = 0
    let prev = pcm[base]
    for (let i = 0; i < frameLen; i++) {
      const v = pcm[base + i]
      sumSq += v * v
      if ((v >= 0 && prev < 0) || (v < 0 && prev >= 0)) crossings++
      prev = v
    }
    const rms = Math.sqrt(sumSq / frameLen)
    rmsList[f] = rms
    zcrList[f] = crossings / frameLen
    if (rms > maxRms) maxRms = rms
  }

  if (maxRms < 0.005) return 0

  // Dynamic energy threshold based on active level
  const threshold = Math.max(0.01, maxRms * 0.12)
  let speechFrames = 0
  for (let f = 0; f < frameCount; f++) {
    const rms = rmsList[f]
    const zcr = zcrList[f]
    if (rms >= threshold && zcr >= 0.01 && zcr <= 0.35) {
      speechFrames++
    }
  }
  return speechFrames / frameCount
}

function titleHint(title: string): 'master' | 'mic' | 'game' | null {
  const t = title.toLowerCase()
  if (/\b(master|mix|stream|all|combined)\b/.test(t)) return 'master'
  if (/\b(mic|microphone|voice|commentary|vocal|shure|blue yeti|goxlr|discord)\b/.test(t)) return 'mic'
  if (/\b(game|desktop|system|sfx|gameplay|music)\b/.test(t)) return 'game'
  return null
}

/**
 * Classifies OBS multi-track audio streams into Master Mix vs. isolated Mic / Game stems.
 * Produces safe default export mix (avoiding doubled echo) and cleanest caption source track.
 */
export function classifyObsAudioTracks(
  tracks: AudioTrackInfo[],
  vadSpeechRatios: Record<number, number>,
  pairwiseCorrelations: PairwiseCorrelation[]
): {
  analysis: AudioTrackAnalysis[]
  recommendedCaptionAudioIndex: number
  recommendedAudioMix: AudioMixEntry[]
} {
  if (tracks.length === 0) {
    return {
      analysis: [],
      recommendedCaptionAudioIndex: 0,
      recommendedAudioMix: []
    }
  }

  if (tracks.length === 1) {
    const t = tracks[0]
    const ratio = vadSpeechRatios[t.audioIndex] ?? 0
    return {
      analysis: [
        {
          audioIndex: t.audioIndex,
          speechRatio: ratio,
          isMasterMix: false,
          containedInTrack: null,
          role: titleHint(t.title) ?? (ratio > 0.05 ? 'mic' : 'unknown')
        }
      ],
      recommendedCaptionAudioIndex: t.audioIndex,
      recommendedAudioMix: [{ audioIndex: t.audioIndex, enabled: true, gain: 1 }]
    }
  }

  const containedByMaster = new Map<number, number>()
  const masterCounts = new Map<number, number>()

  for (const pair of pairwiseCorrelations) {
    if (!pair.isContained || pair.masterIndex === pair.stemIndex) continue
    // Prefer lower track index (OBS Track 1 is conventionally the Master Mix) unless title strongly disagrees
    const masterTrack = tracks.find((t) => t.audioIndex === pair.masterIndex)
    const stemTrack = tracks.find((t) => t.audioIndex === pair.stemIndex)
    if (!masterTrack || !stemTrack) continue

    const mHint = titleHint(masterTrack.title)
    const sHint = titleHint(stemTrack.title)
    if (sHint === 'master' && mHint !== 'master') continue

    if (!containedByMaster.has(pair.stemIndex)) {
      containedByMaster.set(pair.stemIndex, pair.masterIndex)
      masterCounts.set(pair.masterIndex, (masterCounts.get(pair.masterIndex) ?? 0) + 1)
    }
  }

  // Pick the primary master track if any containment was detected
  let primaryMasterIndex: number | null = null
  let bestMasterScore = -1
  for (const [mIdx, count] of masterCounts.entries()) {
    const track = tracks.find((t) => t.audioIndex === mIdx)
    const hintBonus = track && titleHint(track.title) === 'master' ? 2 : 0
    const indexBonus = mIdx === 0 ? 0.5 : 0
    const score = count + hintBonus + indexBonus
    if (score > bestMasterScore) {
      bestMasterScore = score
      primaryMasterIndex = mIdx
    }
  }

  // Determine the best mic stem (isolated stem preferred over master mix)
  const candidateMicTracks = tracks.filter((t) => t.audioIndex !== primaryMasterIndex)
  let bestMicIndex = tracks[0].audioIndex
  let bestMicScore = -1

  for (const t of candidateMicTracks.length > 0 ? candidateMicTracks : tracks) {
    const ratio = vadSpeechRatios[t.audioIndex] ?? 0
    const hint = titleHint(t.title)
    const hintBonus = hint === 'mic' ? 0.45 : hint === 'game' ? -0.35 : 0
    const monoBonus = t.channels === 1 ? 0.08 : 0
    const score = ratio + hintBonus + monoBonus
    if (score > bestMicScore) {
      bestMicScore = score
      bestMicIndex = t.audioIndex
    }
  }

  const analysis: AudioTrackAnalysis[] = tracks.map((t) => {
    const ratio = vadSpeechRatios[t.audioIndex] ?? 0
    const isMasterMix = primaryMasterIndex !== null && t.audioIndex === primaryMasterIndex
    const containedInTrack = !isMasterMix ? (containedByMaster.get(t.audioIndex) ?? null) : null
    const hint = titleHint(t.title)

    let role: AudioTrackAnalysis['role'] = 'unknown'
    if (isMasterMix) {
      role = 'master'
    } else if (t.audioIndex === bestMicIndex && (ratio >= 0.03 || hint === 'mic')) {
      role = 'mic'
    } else if (hint === 'game') {
      role = 'game'
    } else if (primaryMasterIndex === null && t.audioIndex !== bestMicIndex) {
      role = 'game'
    }

    return {
      audioIndex: t.audioIndex,
      speechRatio: ratio,
      isMasterMix,
      containedInTrack,
      role
    }
  })

  // Safe default export mix:
  // - If Master Mix is present -> enable ONLY Master Mix at 100% (zero double-mix echo!)
  // - If separate stems -> enable Mic at 100% (0 dB) and Game/other stems at 63% (-4 dB)
  const recommendedAudioMix: AudioMixEntry[] = analysis.map((item) => {
    if (primaryMasterIndex !== null) {
      return {
        audioIndex: item.audioIndex,
        enabled: item.audioIndex === primaryMasterIndex,
        gain: 1
      }
    }
    return {
      audioIndex: item.audioIndex,
      enabled: true,
      gain: item.audioIndex === bestMicIndex ? 1 : 0.63
    }
  })

  // Best caption source: isolated mic track if it has real speech or mic title; else master/best track
  const micEntry = analysis.find((a) => a.audioIndex === bestMicIndex)
  const masterEntry =
    primaryMasterIndex !== null ? analysis.find((a) => a.audioIndex === primaryMasterIndex) : undefined
  const recommendedCaptionAudioIndex =
    micEntry && (micEntry.speechRatio >= 0.02 || micEntry.role === 'mic')
      ? micEntry.audioIndex
      : (masterEntry?.audioIndex ?? tracks[0].audioIndex)

  return {
    analysis,
    recommendedCaptionAudioIndex,
    recommendedAudioMix
  }
}

/** Timeline waveform peaks: a live gain-weighted blend of all enabled tracks. */
export function computeMixedWaveform(
  waveformsByTrack: Record<number, number[]> | undefined,
  audioMix: AudioMixEntry[],
  fallbackWaveform: number[]
): number[] {
  if (!waveformsByTrack || Object.keys(waveformsByTrack).length === 0) {
    return fallbackWaveform
  }

  const active = audioMix.filter(
    (entry) => entry.enabled && entry.gain > 0 && Array.isArray(waveformsByTrack[entry.audioIndex])
  )
  if (active.length === 0) {
    const len = fallbackWaveform.length || 240
    return Array.from({ length: len }, () => 0.06)
  }
  if (active.length === 1) {
    const src = waveformsByTrack[active[0].audioIndex]
    const gain = Math.max(0.1, active[0].gain)
    if (Math.abs(gain - 1) < 0.01) return src
    return src.map((p) => Math.max(0.06, Math.min(1, p * gain)))
  }

  const length = waveformsByTrack[active[0].audioIndex].length
  const raw = new Float64Array(length)
  let maxVal = 0.001

  for (let i = 0; i < length; i++) {
    let sum = 0
    for (const entry of active) {
      const trackPeaks = waveformsByTrack[entry.audioIndex]
      if (i < trackPeaks.length) {
        sum += trackPeaks[i] * entry.gain
      }
    }
    raw[i] = sum
    if (sum > maxVal) maxVal = sum
  }

  const scale = maxVal > 1 ? 1 / maxVal : 1
  const out = new Array<number>(length)
  for (let i = 0; i < length; i++) {
    out[i] = Math.max(0.06, Math.min(1, raw[i] * scale))
  }
  return out
}
