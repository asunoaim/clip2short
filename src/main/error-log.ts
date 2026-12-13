import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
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
      if (!existsSync(this.logDir)) {
        mkdirSync(this.logDir, { recursive: true })
      }
      this.trimIfOversized()
      const stamp = new Date().toISOString()
      const cleanMessage = String(message || 'Unknown error').trim()
      const cleanStack = stack ? `\n${String(stack).trim()}` : ''
      const entry = `[${stamp}] [${source}] ${cleanMessage}${cleanStack}\n\n`
      appendFileSync(this.logPath, entry, 'utf8')
    } catch {
      // Never throw from error logging
    }
  }

  ensureExists(): string {
    try {
      if (!existsSync(this.logDir)) {
        mkdirSync(this.logDir, { recursive: true })
      }
      if (!existsSync(this.logPath)) {
        writeFileSync(this.logPath, '', 'utf8')
      }
    } catch {
      // Best-effort
    }
    return this.logPath
  }

  private trimIfOversized(): void {
    try {
      if (!existsSync(this.logPath)) return
      const size = statSync(this.logPath).size
      if (size <= MAX_LOG_BYTES) return
      const content = readFileSync(this.logPath, 'utf8')
      const kept = content.slice(-Math.floor(MAX_LOG_BYTES * 0.6))
      writeFileSync(this.logPath, kept, 'utf8')
    } catch {
      // Best-effort rotation
    }
  }
}
