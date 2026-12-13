const path = require('node:path')
const { flipFuses, getCurrentFuseWire, FuseVersion, FuseV1Options } = require('@electron/fuses')

const FUSE_CONFIG = {
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true
}

/**
 * electron-builder afterPack hook: hardens the packaged Electron binary with
 * official Electron Fuses and immediately reads back the fuse wire to verify
 * every fuse matches before NSIS packaging proceeds.
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return

  const exeName = `${context.packager.appInfo.productFilename}.exe`
  const exePath = path.join(context.appOutDir, exeName)

  await flipFuses(exePath, {
    version: FuseVersion.V1,
    ...FUSE_CONFIG
  })

  const wire = await getCurrentFuseWire(exePath)
  for (const [optKey, expectedBool] of Object.entries(FUSE_CONFIG)) {
    const expectedChar = expectedBool ? 49 : 48 // ASCII '1' / '0'
    const actualChar = wire[Number(optKey)]
    if (actualChar !== expectedChar) {
      throw new Error(
        `Electron fuse verification failed for option ${optKey} on ${exePath}: expected ${expectedChar}, got ${actualChar}`
      )
    }
  }

  console.log(`  • applied and verified Electron security fuses  executable=${exePath}`)
}
