function parseVersion(value: unknown): number[] {
  const match = typeof value === 'string' && /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value)
  if (!match) throw new Error('Invalid release version')
  const parts = match.slice(1).map(Number)
  if (!parts.every(Number.isSafeInteger)) throw new Error('Invalid release version')
  return parts
}

export async function checkForUpdates(current: string) {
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
  return { current, update: newer ? latest.join('.') : null }
}
