import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { WhisperBackend, WhisperModelId } from '@shared/types'
import { parseVulkanDevices, selectBestVulkanDevice } from '@shared/whisper-devices'

const execFileAsync = promisify(execFile)

export const WHISPER_MODELS: Record<
  WhisperModelId,
  {
    id: WhisperModelId
    label: string
    fileName: string
    sizeBytes: number
    sha256: string
    url: string
    dtwPreset: string
  }
> = {
  'small-q5_1': {
    id: 'small-q5_1',
    label: 'Small',
    fileName: 'ggml-small-q5_1.bin',
    sizeBytes: 190_085_487,
    sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin',
    dtwPreset: 'small'
  },
  'large-v3-turbo-q5_0': {
    id: 'large-v3-turbo-q5_0',
    label: 'Turbo',
    fileName: 'ggml-large-v3-turbo-q5_0.bin',
    sizeBytes: 574_041_195,
    sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q5_0.bin',
    dtwPreset: 'large.v3.turbo'
  }
}

export const SILERO_VAD_MODEL = {
  fileName: 'ggml-silero-v6.2.0.bin',
  sizeBytes: 885_099,
  sha256: '2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987',
  url: 'https://huggingface.co/ggml-org/whisper-vad/resolve/9ffd54a1e1ee413ddf265af9913beaf518d1639b/ggml-silero-v6.2.0.bin'
} as const

export function getWhisperModelsDir(userDataPath?: string): string {
  if (userDataPath) {
    return join(userDataPath, 'whisper-models')
  }
  return resolve(process.cwd(), 'vendor', 'whisper-models')
}

export function getModelFilePath(modelsDir: string, modelId: WhisperModelId): string {
  return join(modelsDir, WHISPER_MODELS[modelId].fileName)
}

export function getVadModelFilePath(modelsDir: string): string {
  return join(modelsDir, SILERO_VAD_MODEL.fileName)
}

export function listInstalledModels(modelsDir?: string): {
  installedModels: WhisperModelId[]
  vadModelInstalled: boolean
} {
  if (!modelsDir) {
    return { installedModels: [], vadModelInstalled: false }
  }
  const installedModels: WhisperModelId[] = []
  for (const id of Object.keys(WHISPER_MODELS) as WhisperModelId[]) {
    if (existsSync(getModelFilePath(modelsDir, id))) {
      installedModels.push(id)
    }
  }
  const vadModelInstalled = existsSync(getVadModelFilePath(modelsDir))
  return { installedModels, vadModelInstalled }
}

function candidateWhisperDirs(resourcesPath?: string): string[] {
  const dirs: string[] = []
  if (resourcesPath) {
    dirs.push(join(resourcesPath, 'whisper'))
  }
  dirs.push(resolve(process.cwd(), 'vendor', 'whisper'))
  dirs.push(resolve(__dirname, '..', '..', 'vendor', 'whisper'))
  return dirs
}

export interface WhisperCapabilities {
  whisperFound: boolean
  whisperPath: string | null
  vadCliPath: string | null
  whisperBackend: WhisperBackend
  whisperDeviceName: string | null
  whisperDeviceIndex: number | null
  installedModels: WhisperModelId[]
  vadModelInstalled: boolean
}

interface VulkanProbeResult {
  deviceName: string
  deviceIndex: number | null
}

async function runProbeCommand(
  whisperDir: string,
  whisperPath: string,
  args: string[]
): Promise<string> {
  try {
    const { stdout, stderr } = await execFileAsync(whisperPath, args, {
      cwd: whisperDir,
      timeout: 6000
    })
    return `${stdout}\n${stderr}`
  } catch (err: unknown) {
    // Non-zero exit is expected when probing with a nonexistent model path; ggml_backend_load_all()
    // already prints all Vulkan devices to stderr before whisper_init fails to open the missing model.
    const e = err as { stdout?: string; stderr?: string }
    return `${e.stdout ?? ''}\n${e.stderr ?? ''}`
  }
}

async function probeVulkanDevice(
  whisperDir: string,
  whisperPath: string
): Promise<VulkanProbeResult | null> {
  const vulkanDll = join(whisperDir, 'ggml-vulkan.dll')
  if (!existsSync(vulkanDll)) {
    return null
  }

  // Trigger ggml_backend_load_all() without downloading/loading a model:
  // whisper-cli checks that both -m and -f exist before loading backends, then exits cleanly on bad magic.
  const probeOut = await runProbeCommand(whisperDir, whisperPath, [
    '-m',
    whisperPath,
    '-f',
    whisperPath
  ])
  const devices = parseVulkanDevices(probeOut)

  // Require at least one parsed non-software hardware Vulkan device; never assume Vulkan works
  // from a generic "ggml_vulkan" line (which also appears on "Found 0 Vulkan devices").
  if (devices.length === 0) {
    return null
  }

  const best = selectBestVulkanDevice(devices)
  if (!best) {
    // Only software/Dozen adapters were found — refuse Vulkan and use CPU safely.
    return null
  }
  return {
    deviceName: `${best.name} (Vulkan)`,
    deviceIndex: best.index
  }
}

export function resolveBundledWhisperPaths(resourcesPath?: string): {
  whisperDir: string | null
  whisperPath: string | null
  vadCliPath: string | null
} {
  const cliName = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'
  const vadName =
    process.platform === 'win32'
      ? 'whisper-vad-speech-segments.exe'
      : 'whisper-vad-speech-segments'

  for (const dir of candidateWhisperDirs(resourcesPath)) {
    const candidate = join(dir, cliName)
    if (existsSync(candidate)) {
      const vadCandidate = join(dir, vadName)
      return {
        whisperDir: dir,
        whisperPath: candidate,
        vadCliPath: existsSync(vadCandidate) ? vadCandidate : null
      }
    }
  }
  return { whisperDir: null, whisperPath: null, vadCliPath: null }
}

export async function detectWhisperCapabilities(
  resourcesPath?: string,
  userDataPath?: string
): Promise<WhisperCapabilities> {
  const modelsDir = userDataPath ? getWhisperModelsDir(userDataPath) : undefined
  const { installedModels, vadModelInstalled } = listInstalledModels(modelsDir)
  const { whisperDir, whisperPath, vadCliPath } = resolveBundledWhisperPaths(resourcesPath)

  if (!whisperPath || !whisperDir) {
    return {
      whisperFound: false,
      whisperPath: null,
      vadCliPath: null,
      whisperBackend: 'none',
      whisperDeviceName: null,
      whisperDeviceIndex: null,
      installedModels,
      vadModelInstalled
    }
  }

  const vulkanProbe = await probeVulkanDevice(whisperDir, whisperPath)
  if (vulkanProbe) {
    return {
      whisperFound: true,
      whisperPath,
      vadCliPath,
      whisperBackend: 'vulkan',
      whisperDeviceName: vulkanProbe.deviceName,
      whisperDeviceIndex: vulkanProbe.deviceIndex,
      installedModels,
      vadModelInstalled
    }
  }

  const hasOpenBlas = existsSync(join(whisperDir, 'libopenblas.dll'))
  return {
    whisperFound: true,
    whisperPath,
    vadCliPath,
    whisperBackend: 'cpu',
    whisperDeviceName: hasOpenBlas ? 'CPU (OpenBLAS)' : 'CPU',
    whisperDeviceIndex: null,
    installedModels,
    vadModelInstalled
  }
}
