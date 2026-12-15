import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const MAX_LOG_BYTES = 512 * 1024

export class ErrorLog {
  private readonly logDir: string
  private readonly logPath: string

  constructor(userDataPath: string) {
    this.logDir = join(userDataPath, 'logs')
    this.logPath = join(this.logDir, 'clip2short-errors.log')
  }

  getLogPath(): string {
    return this.logPath
  }

  append(source: string, message: string, stack?: string): void {
    try {
      mkdirSync(this.logDir, { recursive: true })
      this.trimIfOversized()
      const cleanMessage = String(message || 'Unknown error').trim()
      const cleanStack = stack ? `\n${String(stack).trim()}` : ''
      appendFileSync(this.logPath, `[${new Date().toISOString()}] [${source}] ${cleanMessage}${cleanStack}\n\n`, 'utf8')
    } catch {
      // Never throw from error logging
    }
  }

  ensureExists(): string {
    try {
      mkdirSync(this.logDir, { recursive: true })
      appendFileSync(this.logPath, '', 'utf8')
    } catch {
      // Best-effort
    }
    return this.logPath
  }

  private trimIfOversized(): void {
    try {
      if (statSync(this.logPath).size <= MAX_LOG_BYTES) return
      const kept = readFileSync(this.logPath, 'utf8').slice(-Math.floor(MAX_LOG_BYTES * 0.6))
      writeFileSync(this.logPath, kept, 'utf8')
    } catch {
      // Best-effort rotation
    }
  }
}
