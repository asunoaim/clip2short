/// <reference types="vite/client" />
import type { Clip2ShortApi } from '@shared/types'

declare global {
  interface Window {
    clip2short: Clip2ShortApi
  }
}

export {}
