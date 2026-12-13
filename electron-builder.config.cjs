'use strict'

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.clip2short.app',
  productName: 'Clip2Short',
  copyright: 'Copyright © 2026 Clip2Short Contributors',
  electronVersion: '45.5.0',

  directories: {
    output: 'release',
    buildResources: 'build'
  },

  asar: true,
  afterPack: 'scripts/after-pack.cjs',

  // Main and preload only import Node built-ins + Electron; renderer is fully bundled by Vite.
  files: ['out/**/*', 'package.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md', '!node_modules/**/*'],

  extraResources: [
    {
      from: 'vendor/ffmpeg/bin',
      to: 'ffmpeg/bin',
      filter: ['ffmpeg.exe', 'ffprobe.exe', '*.dll']
    },
    {
      from: 'vendor/ffmpeg/LICENSE.txt',
      to: 'ffmpeg/LICENSE.txt'
    },
    {
      from: 'vendor/whisper',
      to: 'whisper',
      filter: ['**/*']
    },
    {
      from: 'vendor/speech',
      to: 'speech',
      filter: [require('./src/main/silero.json').fileName]
    },
    {
      from: 'vendor/facecam',
      to: 'facecam',
      filter: ['**/*']
    },
    {
      from: 'LICENSE',
      to: 'LICENSE'
    },
    {
      from: 'THIRD_PARTY_NOTICES.md',
      to: 'THIRD_PARTY_NOTICES.md'
    },
    {
      from: 'licenses',
      to: 'licenses'
    }
  ],

  win: {
    icon: 'build/icon.ico',
    target: [
      {
        target: 'nsis',
        arch: ['x64']
      }
    ],
    artifactName: 'Clip2Short-Setup-${version}-x64.${ext}',
    // Keep resedit metadata/icon embedding enabled on unsigned builds.
    signAndEditExecutable: true
  },

  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Clip2Short',
    deleteAppDataOnUninstall: false,
    uninstallDisplayName: 'Clip2Short',
    license: 'LICENSE'
  }
}
