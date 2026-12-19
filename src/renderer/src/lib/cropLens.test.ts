import { expect, it } from 'vitest'
import { resizeCamRect } from '@shared/layout'
import { lensGeometry } from './cropLens'

const rect = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }

it('centers each corner and the grabbed point along each edge', () => {
  for (const [handle, x, y] of [
    ['nw', 100, 100], ['ne', 400, 100], ['sw', 100, 300], ['se', 400, 300],
    ['n', 175, 100], ['s', 175, 300], ['w', 100, 150], ['e', 400, 150]
  ] as const) {
    expect(lensGeometry(rect, handle, 1000, 500, 0.25)).toMatchObject({ x, y })
  }
})

it('rounds the origin and size separately like export, not the combined edge', () => {
  const box = { ...rect, x: 0.101, w: 0.301 }
  expect(lensGeometry(box, 'e', 1000, 500, 0.5).x).toBe(400)
})

it('follows a two-pixel resize at a frame boundary', () => {
  const start = { ...rect, x: 0.7 }
  const smaller = resizeCamRect(start, 'e', -2 / 1920, 0, 16 / 9, 'pip')
  expect(lensGeometry(start, 'e', 1920, 1080, 0.5).x).toBe(1920)
  expect(lensGeometry(smaller, 'e', 1920, 1080, 0.5).x).toBe(1918)
})
