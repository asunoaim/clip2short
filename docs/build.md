# Build on Windows

The public source snapshot uses the [Clip2Short license](../LICENSE). These notes describe the build used for the Windows release.

Use Windows 11 x64, Node.js 24 with npm, and Windows PowerShell. Run the following commands at the repository root.

```powershell
npm ci
npm run fetch:ffmpeg
npm run fetch:whisper
npm run fetch:facecam
npm run dev
```

The downloads populate `vendor/`. The [FFmpeg release](https://github.com/asunoaim/clip2short/releases/tag/ffmpeg-lgpl-n8.1.3-ga8029b6528) includes the Windows binaries, matching source archives and build scripts. The [whisper.cpp release](https://github.com/asunoaim/clip2short/releases/tag/whisper-vulkan-b5907) includes the speech engine. Its [build recipe](build-whisper-vulkan.yml) is here for reference. The Whisper setup step also downloads and checks the small Silero speech detector for offline use. The app downloads caption models separately when you choose one.

## Verify the build

```powershell
npm run typecheck
npm test
npm run build
npm run verify:package
```

If Windows PowerShell cannot find `Get-FileHash` when npm launches a script, open a fresh Windows PowerShell session and try again. A terminal that passes a custom `PSModulePath` to npm can hide the built-in module.

## Package the installer

```powershell
npm run dist:win
```

This first runs `npm run verify:release` to compare the package and lockfile versions with the Windows installer name, download links, release notes links and checksum example. It then runs the build and package checks again. It writes the unsigned installer to `release/`. The checks verify the FFmpeg version and build options, the speech engine files, the camera model and runtime, and the bundled license files.

After publishing a stable release, run `npm run verify:release -- --published`. This checks the latest release notes and downloads the installer without running it. It compares the size and SHA-256 checksum with GitHub and `SHA256SUMS.txt`.

## Find the code

| Folder | Responsibility |
| --- | --- |
| [src/main](../src/main) | Window management, local files, previews, transcription and export |
| [src/preload](../src/preload) | Calls the editor can make to the desktop process |
| [src/renderer](../src/renderer) | Editor controls, timeline and live preview |
| [src/shared](../src/shared) | Framing, caption rendering and video processing rules shared by preview and export |
