export interface VulkanDeviceCandidate {
  index: number
  name: string
  rawLine: string
  uma: boolean | null
  isSoftware: boolean
  tier: 'discrete' | 'integrated' | 'unknown'
}

const SOFTWARE_ADAPTER_RE =
  /(microsoft basic render driver|dozen|direct3d12|llvmpipe|swiftshader|warp|\bsoftware\b)/i

const DISCRETE_GPU_RE =
  /(nvidia|geforce|\brtx\b|\bgtx\b|quadro|tesla|titan|radeon\s+rx|radeon\s+pro|intel.*\barc\b)/i

const INTEGRATED_GPU_RE =
  /(intel.*\b(uhd|hd|iris|graphics)\b|amd\s+radeon\(tm\)\s+graphics|vega\s*\d+\s*graphics|apu)/i

/**
 * Parses `ggml_vulkan:` device enumeration lines emitted by `whisper-cli` / `ggml-vulkan.dll`.
 * Example:
 * `ggml_vulkan: 0 = NVIDIA GeForce RTX 3070 (NVIDIA) | uma: 0 | fp16: 1 | ...`
 */
export function parseVulkanDevices(output: string): VulkanDeviceCandidate[] {
  const devices: VulkanDeviceCandidate[] = []
  const seen = new Set<number>()
  const lines = output.split(/\r?\n/)

  for (const line of lines) {
    const match = /ggml_vulkan:\s*(\d+)\s*=\s*([^|\r\n]+)/i.exec(line)
    if (!match) continue

    const index = Number(match[1])
    if (!Number.isInteger(index) || index < 0 || seen.has(index)) continue
    seen.add(index)

    const rawDesc = match[2].trim()
    // Strip trailing vendor/driver parentheses like "(NVIDIA)" or "(AMD open-source driver)"
    // while keeping "(TM)" / "(R)" trademarks intact inside the GPU name.
    const cleanName = rawDesc.replace(/\s+\((?!TM\)|R\))[^)]*\)\s*$/i, '').trim() || rawDesc

    const umaMatch = /\buma:\s*(0|1)\b/i.exec(line)
    const uma = umaMatch ? umaMatch[1] === '1' : null
    // Match software/Dozen adapters strictly against the device/driver name (before `|`),
    // never against `| warp size: 32` metadata!
    const isSoftware = SOFTWARE_ADAPTER_RE.test(rawDesc)

    let tier: VulkanDeviceCandidate['tier'] = 'unknown'
    if (uma === false) {
      tier = 'discrete'
    } else if (uma === true) {
      tier = 'integrated'
    } else if (DISCRETE_GPU_RE.test(cleanName)) {
      tier = 'discrete'
    } else if (INTEGRATED_GPU_RE.test(cleanName)) {
      tier = 'integrated'
    }

    devices.push({
      index,
      name: cleanName,
      rawLine: line.trim(),
      uma,
      isSoftware,
      tier
    })
  }

  return devices
}

/**
 * Picks the fastest hardware Vulkan GPU, rejecting software/Dozen translation adapters and
 * preferring discrete GPUs (dedicated VRAM) over integrated GPUs on dual-GPU Windows systems.
 */
export function selectBestVulkanDevice(
  devices: VulkanDeviceCandidate[]
): VulkanDeviceCandidate | null {
  const hardware = devices.filter((d) => !d.isSoftware)
  if (hardware.length === 0) return null

  const tierScore = (d: VulkanDeviceCandidate): number => {
    if (d.tier === 'discrete') return 3
    if (d.tier === 'unknown') return 2
    return 1
  }

  const sorted = [...hardware].sort((a, b) => {
    const scoreDiff = tierScore(b) - tierScore(a)
    if (scoreDiff !== 0) return scoreDiff
    // Tie-breaker: prefer explicit discrete vendor keywords if both have same tier
    const aDiscreteHint = DISCRETE_GPU_RE.test(a.name) ? 1 : 0
    const bDiscreteHint = DISCRETE_GPU_RE.test(b.name) ? 1 : 0
    if (bDiscreteHint !== aDiscreteHint) return bDiscreteHint - aDiscreteHint
    return a.index - b.index
  })

  return sorted[0] ?? null
}

const GPU_FAILURE_PATTERNS = [
  /VULKAN_NO_GPU_FOUND/i,
  /VULKAN_TIMEOUT/i,
  /whisper_backend_init_gpu:\s*no gpu found/i,
  /ggml_vulkan/i,
  /\bvk::/i,
  /ErrorDeviceLost|ErrorOutOfDeviceMemory|ErrorInitializationFailed/i,
  /failed to allocate.*(?:vulkan|gpu|vram|device)/i,
  /out of (?:device )?memory/i,
  /exited with code (?:-1073741819|3221225477|-1073741795|3221225501|-1073740791|3221226505|0xc0000005|0xc000001d|0xc0000409)/i
]

const NON_GPU_INPUT_PATTERNS = [
  /error:\s*failed to open\b/i,
  /error:\s*failed to read\b/i,
  /error:\s*model file not found/i,
  /error:\s*input file not found/i,
  /invalid model data/i,
  /failed to load model/i
]

/**
 * Distinguishes Vulkan/driver/VRAM/watchdog/crash errors (which should automatically fall back
 * to CPU `-ng`) from bad model/audio input errors (which should surface immediately without retrying).
 * Strong GPU signals are checked first because VRAM OOM failures emit both `ggml_vulkan` /
 * `ErrorOutOfDeviceMemory` AND a trailing `failed to load model` line in the same stderr tail.
 */
export function isGpuRelatedWhisperError(message: string): boolean {
  if (!message) return false
  if (GPU_FAILURE_PATTERNS.some((re) => re.test(message))) {
    return true
  }
  if (NON_GPU_INPUT_PATTERNS.some((re) => re.test(message))) {
    return false
  }
  return false
}
