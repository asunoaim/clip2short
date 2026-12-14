import { expect, it } from 'vitest'
import { draftRecovery, exportProblem, importProblem } from './mediaErrors'

it('keeps commands, arguments and folder names out of the editor', () => {
  const details = 'Command failed: ffprobe -v quiet sample-folder/Interrupted.mp4'
  expect(importProblem(details)).toContain('still saving')
  for (const problem of [importProblem, exportProblem]) {
    expect(problem(details)).not.toMatch(/Command|ffprobe|sample-folder|Interrupted/)
  }
})

it('offers a way to recover when the recording or destination is unavailable', () => {
  expect(importProblem('ENOENT')).toContain('moved')
  expect(importProblem('No readable video stream')).toContain('video')
  expect(exportProblem('Export folder unavailable')).toContain('another folder')
  expect(exportProblem('ENOSPC')).toContain('Free up space')
  expect(exportProblem('EBUSY')).toContain('Close the file')
})

it('limits recovery advice to the last known save state', () => {
  expect(draftRecovery('saved')).toContain('last saved draft')
  expect(draftRecovery('saving')).toContain('in progress')
  expect(draftRecovery('failed')).toContain('last save failed')
  expect(draftRecovery(null)).not.toContain('saved draft')
})
