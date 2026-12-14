export function parseVersion(value: unknown): number[] {
  const match = typeof value === 'string' && /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value)
  if (!match) throw new Error('Invalid release version')
  const parts = match.slice(1).map(Number)
  if (!parts.every(Number.isSafeInteger)) throw new Error('Invalid release version')
  return parts
}

export function releasePage(version: string | null): string {
  const page = version === null ? 'latest' : 'tag/v' + parseVersion(version).join('.')
  return 'https://github.com/asunoaim/clip2short/releases/' + page
}

export class UpdateLimit extends Error {
  constructor(readonly retryAt: number | null) {
    super('GitHub temporarily paused update checks')
  }
}

export function checkLimit(response: Response) {
  const retry = response.headers.get('retry-after')
  const exhausted = response.headers.get('x-ratelimit-remaining') === '0'
  if (response.status !== 429 && !(response.status === 403 && (retry || exhausted))) return

  const now = Date.now()
  const after = retry && /^\d+$/.test(retry)
    ? now + Number(retry) * 1000 : Date.parse(retry ?? '')
  const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000
  const time = Math.max(Number.isFinite(after) ? after : 0, exhausted ? reset : 0)
  throw new UpdateLimit(time > now && Number.isFinite(new Date(time).getTime()) ? time : null)
}
