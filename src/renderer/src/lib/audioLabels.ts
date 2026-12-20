import type { AudioTrackAnalysis, AudioTrackInfo } from '@shared/types'

const names = { master: 'Master mix', mic: 'Mic', game: 'Game' }

export function audioLabels(
  tracks: Pick<AudioTrackInfo, 'audioIndex'>[] = [],
  analysis: Pick<AudioTrackAnalysis, 'audioIndex' | 'role'>[] = []
) {
  const labels: Record<number, string> = {}
  const roles = new Map(analysis.map(({ audioIndex, role }) => [audioIndex, role]))
  for (const { audioIndex } of tracks) {
    const role = roles.get(audioIndex)
    if (!role || role === 'unknown') {
      labels[audioIndex] = `Track ${audioIndex + 1}`
      continue
    }
    const group = tracks.filter(t => roles.get(t.audioIndex) === role)
    const number = group.findIndex(t => t.audioIndex === audioIndex) + 1
    labels[audioIndex] = group.length > 1 ? `${names[role]} ${number}` : names[role]
  }
  return labels
}

export function trackDescription(name: string, title: string) {
  return title && title.toLowerCase() !== name.toLowerCase() ? `${name} · ${title}` : name
}

// Keep the full recording title in the options panel.
export function trackSubtitle(name: string, title: string) {
  const role = name.replace(/ \d+$/, '')
  if (title.toLowerCase() === name.toLowerCase() || title === 'Audio ' + name) return ''
  if (role === 'Track' || !title.toLowerCase().startsWith(role.toLowerCase())) return title
  const rest = title.slice(role.length)
  return rest.match(/^\s*[-:|]\s*(.+)$/)?.[1] ?? title
}
