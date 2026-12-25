import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

export function run(name: 'ffmpeg' | 'ffprobe', args: string[], input?: Buffer): Buffer {
  const binary = process.platform === 'win32' ? resolve('vendor/ffmpeg/bin', name + '.exe') : name
  return execFileSync(binary, ['-v', 'error', ...args], {
    input, maxBuffer: 16 * 1024 * 1024, timeout: 60_000, stdio: 'pipe'
  })
}

// The Windows checks always fetch the pinned FFmpeg. Elsewhere these tests need one on the PATH.
export function canExport(): boolean {
  if (process.platform === 'win32') return existsSync(resolve('vendor/ffmpeg/bin/ffmpeg.exe'))
  try {
    return run('ffmpeg', ['-hide_banner', '-encoders']).includes('libopenh264')
  } catch {
    return false
  }
}
