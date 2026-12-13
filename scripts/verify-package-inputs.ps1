<#
.SYNOPSIS
  Pre-package compliance and integrity gate run before electron-builder.
  Verifies built bundles, pinned LGPL-only FFmpeg DLLs,
  strict SHA-256-verified whisper.cpp manifest (zero unlisted files), app icons,
  and license files.
#>
[CmdletBinding()]
param(
  [string]$ExpectedFfmpegVersion = 'n8.1.3-41-ga8029b6528',
  [switch]$SkipFfmpegVersionCheck
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot

function Assert-Path([string]$RelPath) {
  $full = Join-Path $RepoRoot $RelPath
  if (!(Test-Path -LiteralPath $full)) {
    throw "PACKAGE GATE FAILED: Missing required file: $RelPath"
  }
  return $full
}

Write-Host "Running Clip2Short pre-package compliance & integrity gate..." -ForegroundColor Cyan

# 1. Verify production Electron build artifacts
foreach ($f in @(
  'out\main\index.js',
  'out\main\engine.js',
  'out\main\facecam.js',
  'out\main\ort-wasm-simd-threaded.mjs',
  'out\preload\index.js',
  'out\preload\caption-export.js',
  'out\renderer\index.html',
  'out\renderer\caption-export.html'
)) {
  Assert-Path $f | Out-Null
}

# 2. Verify license, hook & icon files
foreach ($f in @(
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'licenses\LGPL-3.0.txt',
  'licenses\GPL-3.0.txt',
  'licenses\LGPL-2.1.txt',
  'licenses\MPL-2.0.txt',
  'licenses\Apache-2.0.txt',
  'licenses\FTL.txt',
  'licenses\BSD-2-Clause.txt',
  'licenses\BSD-3-Clause.txt',
  'licenses\BSD-3-Clause-Clear.txt',
  'licenses\BSD-2-Clause-Patent.txt',
  'licenses\MIT.txt',
  'licenses\ISC.txt',
  'licenses\Zlib.txt',
  'licenses\WTFPL.txt',
  'licenses\OFL-1.1.txt',
  'licenses\ONNXRUNTIME-ThirdPartyNotices.txt',
  'scripts\after-pack.cjs',
  'build\icon.ico',
  'build\icon.png'
)) {
  Assert-Path $f | Out-Null
}
Write-Host "  [OK] License notices (15 verbatim license texts), fuse hook, and icons present" -ForegroundColor Green

# 3. Verify pinned LGPL FFmpeg shared build (zero GPL / zero nonfree)
$ffmpegExe = Assert-Path 'vendor\ffmpeg\bin\ffmpeg.exe'
Assert-Path 'vendor\ffmpeg\bin\ffprobe.exe' | Out-Null
Assert-Path 'vendor\ffmpeg\LICENSE.txt' | Out-Null

$ffmpegDlls = Get-ChildItem -LiteralPath (Join-Path $RepoRoot 'vendor\ffmpeg\bin') -Filter '*.dll' -File
foreach ($prefix in @('avcodec-', 'avfilter-', 'avformat-', 'avutil-', 'swresample-', 'swscale-')) {
  if (-not ($ffmpegDlls | Where-Object { $_.Name -like "$prefix*" })) {
    throw "PACKAGE GATE FAILED: Missing LGPL FFmpeg shared DLL ($prefix*.dll) in vendor\ffmpeg\bin"
  }
}

$verLine = (& $ffmpegExe -version 2>&1 | Select-Object -First 1) -join ''
if (-not $SkipFfmpegVersionCheck -and $ExpectedFfmpegVersion -and ($verLine -notmatch [regex]::Escape($ExpectedFfmpegVersion))) {
  throw "PACKAGE GATE FAILED: FFmpeg version mismatch (expected $ExpectedFfmpegVersion to match THIRD_PARTY_NOTICES.md, got: $verLine)"
}

$conf = (& $ffmpegExe -hide_banner -buildconf 2>&1) -join "`n"
if ($conf -match '--enable-gpl' -or $conf -match '--enable-nonfree') {
  throw "PACKAGE GATE FAILED: FFmpeg build contains --enable-gpl or --enable-nonfree!"
}
Write-Host "  [OK] LGPL FFmpeg shared build verified ($ExpectedFfmpegVersion, $($ffmpegDlls.Count) DLLs, zero GPL/nonfree flags)" -ForegroundColor Green

# 4. Verify whisper.cpp bundle strictly against required SHA256SUMS.txt (zero unlisted files)
$whisperDir = Join-Path $RepoRoot 'vendor\whisper'
Assert-Path 'vendor\whisper\whisper-cli.exe' | Out-Null
Assert-Path 'vendor\whisper\LICENSE.whisper.txt' | Out-Null
$sumsPath = Assert-Path 'vendor\whisper\SHA256SUMS.txt'

$entries = Get-Content -LiteralPath $sumsPath | Where-Object { $_.Trim().Length -gt 0 }
if ($entries.Count -eq 0) {
  throw "PACKAGE GATE FAILED: vendor\whisper\SHA256SUMS.txt is empty."
}

$manifestFiles = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$checked = 0
foreach ($entry in $entries) {
  if ($entry -notmatch '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
    throw "PACKAGE GATE FAILED: Malformed whisper SHA256SUMS.txt line: $entry"
  }
  $expected = $Matches[1].ToLowerInvariant()
  $relName = $Matches[2].Trim()
  $null = $manifestFiles.Add($relName)
  $target = Join-Path $whisperDir $relName
  if (!(Test-Path -LiteralPath $target)) {
    throw "PACKAGE GATE FAILED: Missing whisper file from SHA256SUMS.txt: $relName"
  }
  $actual = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $expected) {
    throw "PACKAGE GATE FAILED: SHA-256 mismatch for vendor\whisper\$relName"
  }
  $checked++
}

# Reject any unlisted or stale files inside vendor\whisper\ (since electron-builder copies vendor/whisper/**/*)
$actualFiles = Get-ChildItem -LiteralPath $whisperDir -Recurse -File
foreach ($f in $actualFiles) {
  $rel = $f.FullName.Substring($whisperDir.Length + 1).Replace('\', '/')
  if ($rel -ieq 'SHA256SUMS.txt') { continue }
  if (-not $manifestFiles.Contains($rel)) {
    throw "PACKAGE GATE FAILED: Unlisted file in vendor\whisper\ not covered by SHA256SUMS.txt: $rel"
  }
}

$hasVk = Test-Path -LiteralPath (Join-Path $whisperDir 'ggml-vulkan.dll')
Write-Host "  [OK] whisper.cpp strictly verified ($checked files SHA-256 matched, zero unlisted files, Vulkan GPU: $hasVk)" -ForegroundColor Green

Assert-Path 'vendor\whisper\whisper-vad-speech-segments.exe' | Out-Null
$detector = Get-Content -LiteralPath (Join-Path $RepoRoot 'src\main\silero.json') -Raw | ConvertFrom-Json
$model = Assert-Path "vendor\speech\$($detector.fileName)"
if ((Get-FileHash -LiteralPath $model -Algorithm SHA256).Hash -ne $detector.sha256) {
  throw 'PACKAGE GATE FAILED: Speech detector checksum mismatch.'
}
Write-Host '  [OK] Bundled speech detector verified' -ForegroundColor Green

# 5. Verify the facecam bundle the same way: every file listed, hashed, and nothing extra
$facecamDir = Join-Path $RepoRoot 'vendor\facecam'
$facecamSums = Assert-Path 'vendor\facecam\SHA256SUMS.txt'
$facecamPins = @{
  'face_detection_yunet_2023mar.onnx' = '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4'
  'ort-wasm-simd-threaded.wasm'       = '3260fcdb33b4fc4ec33e89caf392e13625823e01049d3bf32c38464f9dbfe14c'
}
foreach ($name in $facecamPins.Keys) {
  $target = Assert-Path "vendor\facecam\$name"
  $actual = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $facecamPins[$name]) { throw "PACKAGE GATE FAILED: SHA-256 mismatch for vendor\facecam\$name" }
  if (-not (Select-String -LiteralPath $facecamSums -SimpleMatch "$actual  $name" -Quiet)) {
    throw "PACKAGE GATE FAILED: $name missing from vendor\facecam\SHA256SUMS.txt"
  }
}
foreach ($f in Get-ChildItem -LiteralPath $facecamDir -Recurse -File) {
  if ($f.Name -ne 'SHA256SUMS.txt' -and -not $facecamPins.ContainsKey($f.Name)) {
    throw "PACKAGE GATE FAILED: Unlisted file in vendor\facecam\: $($f.Name)"
  }
}
$facecamJs = Get-Content -LiteralPath (Join-Path $RepoRoot 'out\main\facecam.js') -Raw
if ($facecamJs -match 'require\("onnxruntime') {
  throw 'PACKAGE GATE FAILED: out\main\facecam.js still needs node_modules (onnxruntime must be bundled).'
}
Write-Host "  [OK] Facecam model and runtime verified ($($facecamPins.Count) files SHA-256 matched)" -ForegroundColor Green
Write-Host "Pre-package gate PASSED." -ForegroundColor Green
