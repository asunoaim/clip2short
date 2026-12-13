import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Content-Security-Policy for production builds: the page may only run its own bundled scripts,
 * load its own fonts/styles, and play media from the app's private media:// scheme. Injected at
 * build time only, because the Vite dev server relies on inline scripts for hot reload.
 * 'unsafe-inline' styles are required for React `style={{...}}` attributes and Base UI positioning.
 */
const PRODUCTION_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: media:",
  'media-src media:',
  "connect-src 'self'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

function productionCspPlugin(): Plugin {
  return {
    name: 'clip2short-production-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<head>',
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${PRODUCTION_CSP}" />`
      )
    }
  }
}

/**
 * ONNX Runtime imports its WebAssembly loader at run time from the folder of the script using it.
 * Emit that loader next to out/main/facecam.js so it ships inside the app archive.
 */
function onnxLoaderPlugin(): Plugin {
  const fileName = 'ort-wasm-simd-threaded.mjs'
  return {
    name: 'clip2short-onnx-loader',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName,
        source: readFileSync(resolve('node_modules/onnxruntime-web/dist', fileName))
      })
    }
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin(), onnxLoaderPlugin()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        // Self-contained build with its loader inlined: the installed app ships no node_modules
        'onnxruntime-web/wasm': resolve('node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs')
      }
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          engine: resolve('src/main/engine.ts'),
          facecam: resolve('src/main/facecam.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/preload/index.ts'),
          'caption-export': resolve('src/preload/caption-export.ts')
        }
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [react(), tailwindcss(), productionCspPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          'caption-export': resolve('src/renderer/caption-export.html')
        }
      }
    }
  }
})
