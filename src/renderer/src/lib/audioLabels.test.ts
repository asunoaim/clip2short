import { expect, it } from 'vitest'
import { audioLabels, trackDescription, trackSubtitle } from './audioLabels'

const tracks = [0, 1, 2, 3].map(audioIndex => ({ audioIndex }))

it('numbers matching roles in recording order even when analysis arrives out of order', () => {
  expect(audioLabels(tracks, [
    { audioIndex: 3, role: 'game' },
    { audioIndex: 0, role: 'master' },
    { audioIndex: 2, role: 'mic' },
    { audioIndex: 1, role: 'game' }
  ])).toEqual({ 0: 'Master mix', 1: 'Game 1', 2: 'Mic', 3: 'Game 2' })
})

it('keeps unknown and unanalyzed tracks distinct without inferring roles', () => {
  expect(audioLabels(tracks, [
    { audioIndex: 1, role: 'unknown' },
    { audioIndex: 2, role: 'game' }
  ])).toEqual({ 0: 'Track 1', 1: 'Track 2', 2: 'Game', 3: 'Track 4' })
  expect(audioLabels([tracks[0]])).toEqual({ 0: 'Track 1' })
})

it('keeps original titles in track choices without repeating a matching name', () => {
  expect(trackDescription('Mic', 'MIC')).toBe('Mic')
  expect(trackDescription('Game 1', 'Desktop')).toBe('Game 1 · Desktop')
})

it('omits a repeated role prefix while preserving meaningful title text', () => {
  expect(trackSubtitle('Game 1', 'Game - Desktop audio')).toBe('Desktop audio')
  expect(trackSubtitle('Mic', 'Microphone')).toBe('Microphone')
  expect(trackSubtitle('Game 2', 'Game 1')).toBe('Game 1')
  expect(trackSubtitle('Track 2', 'Audio Track 2')).toBe('')
  expect(trackSubtitle('Track 1', 'Commentary')).toBe('Commentary')
})
