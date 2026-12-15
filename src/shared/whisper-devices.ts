interface VulkanDeviceCandidate {
  index: number
  name: string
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
const TIER_SCORE = { discrete: 3, unknown: 2, integrated: 1 } as const

/** Parses `ggml_vulkan:` device lines emitted by `whisper-cli`. */
export function parseVulkanDevices(output: string): VulkanDeviceCandidate[] {
  const devices: VulkanDeviceCandidate[] = []
  const seen = new Set<number>()

  for (const line of output.split(/\r?\n/)) {
    const match = /ggml_vulkan:\s*(\d+)\s*=\s*([^|\r\n]+)/i.exec(line)
    if (!match) continue
    const index = Number(match[1])
    if (!Number.isInteger(index) || index < 0 || seen.has(index)) continue
    seen.add(index)

    const rawDesc = match[2].trim()
    const cleanName = rawDesc.replace(/\s+\((?!TM\)|R\))[^)]*\)\s*$/i, '').trim() || rawDesc
    const umaMatch = /\buma:\s*(0|1)\b/i.exec(line)
    const uma = umaMatch ? umaMatch[1] === '1' : null
    const tier: VulkanDeviceCandidate['tier'] =
      uma === false ? 'discrete'
      : uma === true ? 'integrated'
      : DISCRETE_GPU_RE.test(cleanName) ? 'discrete'
      : INTEGRATED_GPU_RE.test(cleanName) ? 'integrated'
      : 'unknown'

    devices.push({ index, name: cleanName, uma, isSoftware: SOFTWARE_ADAPTER_RE.test(rawDesc), tier })
  }
  return devices
}

export function selectBestVulkanDevice(devices: VulkanDeviceCandidate[]): VulkanDeviceCandidate | null {
  const hardware = devices.filter((d) => !d.isSoftware)
  if (!hardware.length) return null
  return [...hardware].sort((a, b) =>
    TIER_SCORE[b.tier] - TIER_SCORE[a.tier] ||
    Number(DISCRETE_GPU_RE.test(b.name)) - Number(DISCRETE_GPU_RE.test(a.name)) ||
    a.index - b.index
  )[0]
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

export function isGpuRelatedWhisperError(message: string): boolean {
  return Boolean(message) && GPU_FAILURE_PATTERNS.some((re) => re.test(message))
}
