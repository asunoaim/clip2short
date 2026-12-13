<#
.SYNOPSIS
  Launches the built Electron app with C2S_CAPTURE_DIR so Electron captures its exact
  native HWND (including Windows 11 title bar caption buttons) to tmp-ui-check/window.png
  and tmp-ui-check/titlebar-zoom.png, then exits cleanly.
#>
[CmdletBinding()]
param(
  [string]$OutDir = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($OutDir)) {
  $OutDir = Join-Path $RepoRoot 'tmp-ui-check'
}
if (!(Test-Path -LiteralPath $OutDir)) {
  New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

$ElectronExe = Join-Path $RepoRoot 'node_modules\electron\dist\electron.exe'
if (!(Test-Path -LiteralPath $ElectronExe)) {
  # Electron 45+ no longer downloads its binary at `npm install` time; fetch it on demand.
  $installer = Join-Path $RepoRoot 'node_modules\electron\install.js'
  if (Test-Path -LiteralPath $installer) {
    & node $installer
  }
  if (!(Test-Path -LiteralPath $ElectronExe)) {
    throw "Electron binary not found at $ElectronExe. Run npm install, then node node_modules/electron/install.js."
  }
}

$fullPath = Join-Path $OutDir 'window.png'
$zoomPath = Join-Path $OutDir 'titlebar-zoom.png'
Remove-Item -LiteralPath $fullPath,$zoomPath -Force -ErrorAction SilentlyContinue

Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$env:C2S_CAPTURE_DIR = $OutDir
try {
  # Keep test recordings and draft saves out of the editor's normal profile.
  $profileDir = Join-Path $OutDir 'capture-profile'
  $launchArgs = @("--user-data-dir=`"$profileDir`"", "`"$RepoRoot`"")
  $proc = Start-Process -FilePath $ElectronExe -ArgumentList $launchArgs -WorkingDirectory $RepoRoot -PassThru
  if (-not $proc.WaitForExit(15000)) {
    $proc.Kill()
    throw "Timed out waiting for Electron UI capture."
  }
} finally {
  Remove-Item Env:\C2S_CAPTURE_DIR -ErrorAction SilentlyContinue
}

if (!(Test-Path -LiteralPath $fullPath)) {
  throw "Expected screenshot was not written to $fullPath"
}
Write-Host "Captured window screenshot -> $fullPath" -ForegroundColor Green
Write-Host "Captured 2x titlebar zoom  -> $zoomPath" -ForegroundColor Green
