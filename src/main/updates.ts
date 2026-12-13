import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'

function parseVersion(value: unknown): number[] {
  const match = typeof value === 'string' && /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value)
  if (!match) throw new Error('Invalid release version')
  const parts = match.slice(1).map(Number)
  if (!parts.every(Number.isSafeInteger)) throw new Error('Invalid release version')
  return parts
}

async function latestRelease(current: string) {
  const response = await fetch('https://api.github.com/repos/asunoaim/clip2short/releases/latest', {
    headers: { 'User-Agent': 'Clip2Short' },
    signal: AbortSignal.timeout(10000)
  })
  if (!response.ok) throw new Error('Could not check GitHub releases')
  const release = await response.json()
  if (release.draft || release.prerelease) throw new Error('Expected a stable release')
  const latest = parseVersion(release.tag_name)
  const installed = parseVersion(current)
  const difference = latest.findIndex((part, i) => part !== installed[i])
  const newer = difference !== -1 && latest[difference] > installed[difference]
  return { update: newer ? latest.join('.') : null, release }
}

export async function checkForUpdates(current: string) {
  const { update } = await latestRelease(current)
  return { current, update }
}

export async function downloadUpdate(
  current: string,
  expected: string,
  destination: string,
  progress: (percent: number) => void
) {
  // Only install the release the user chose. The editor cannot supply a URL or a file path.
  const { update, release } = await latestRelease(current)
  if (!update || update !== expected) throw new Error('Release changed')
  const name = `Clip2Short-Setup-${update}-x64.exe`
  const asset = release.assets?.find((item: { name: string }) => item.name === name)
  if (!asset || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0) {
    throw new Error('Missing installer or checksum')
  }
  const url = `https://github.com/asunoaim/clip2short/releases/download/${release.tag_name}/${name}`
  const response = await fetch(url, { signal: AbortSignal.timeout(15 * 60 * 1000) })
  if (!response.ok || !response.body) throw new Error('Installer download failed')
  const hash = createHash('sha256')
  let received = 0
  let previous = -1
  await rm(destination, { force: true })
  try {
    await pipeline(
      Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>),
      async function* (source) {
        for await (const chunk of source) {
          received += chunk.length
          if (received > asset.size) throw new Error('Unexpected installer size')
          hash.update(chunk)
          const percent = Math.floor(received * 100 / asset.size)
          if (percent !== previous) progress(percent)
          previous = percent
          yield chunk
        }
      },
      createWriteStream(destination, { flags: 'wx' })
    )
    if (received !== asset.size || 'sha256:' + hash.digest('hex') !== asset.digest) {
      throw new Error('Installer verification failed')
    }
  } catch (error) {
    await rm(destination, { force: true })
    throw error
  }
}
