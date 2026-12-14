export function importProblem(message: string): string {
  if (/ENOENT|no such file|cannot find the file/i.test(message)) {
    return 'The recording may have moved. Check the drive or choose the file again.'
  }
  if (/EBUSY|EACCES|EPERM|permission denied|access is denied/i.test(message)) {
    return 'Check that you can read the file and that the recorder has finished saving it.'
  }
  if (/no readable video stream/i.test(message)) return 'Choose a recording that contains video.'
  if (/space left|disk full|ENOSPC/i.test(message)) return 'Free up space for the playback preview and try again.'
  if (/ffmpeg.*(missing|not found|not installed)|media engine exited/i.test(message)) {
    return 'The video tools could not start. Restart Clip2Short and try again.'
  }
  return 'The recording may be incomplete or still saving. Wait and try again, or choose another clip.'
}

export function exportProblem(message: string): string {
  if (/ENOSPC|not enough space|no space left|(?:disk|drive) (?:is )?full/i.test(message)) {
    return 'Free up space or choose a folder on another drive.'
  }
  if (/export folder unavailable|EACCES|EPERM|permission denied|access is denied/i.test(message)) {
    return 'Can’t save to this folder. Reconnect the drive or choose another folder.'
  }
  if (/EBUSY|in use|being used by another process/i.test(message)) {
    return 'Close the file in other apps and try again.'
  }
  if (/ENOENT|no such file/i.test(message)) return 'Check that the recording and export folder are still available.'
  if (/EEXIST/i.test(message)) return 'That filename is now taken. Try again to use the next available name.'
  return 'Check that the recording is available and the folder has space. The error log has more details.'
}
