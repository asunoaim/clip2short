<#
.SYNOPSIS
  Fills vendor/facecam with the pinned face model (YuNet, MIT) and ONNX Runtime WebAssembly binary
  (MIT), verifying SHA-256 before anything is kept. Fails closed on any mismatch.
#>
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$OutDir = Join-Path $RepoRoot 'vendor\facecam'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$ZooCommit = 'eb9f4f2d4b79b58e5513b5d25d5f0243a8357bf4'
$ModelName = 'face_detection_yunet_2023mar.onnx'
$ModelSha = '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4'
$WasmName = 'ort-wasm-simd-threaded.wasm'
$WasmSha = '3260fcdb33b4fc4ec33e89caf392e13625823e01049d3bf32c38464f9dbfe14c'

function Get-Sha([string]$Path) {
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Install-Verified([string]$TempPath, [string]$Name, [string]$Expected) {
  $actual = Get-Sha $TempPath
  if ($actual -ne $Expected) {
    Remove-Item -LiteralPath $TempPath -Force
    throw "SHA-256 mismatch for $Name (expected $Expected, got $actual)"
  }
  Move-Item -LiteralPath $TempPath -Destination (Join-Path $OutDir $Name) -Force
  Write-Host "  [OK] $Name verified" -ForegroundColor Green
}

$wasmSource = Join-Path $RepoRoot "node_modules\onnxruntime-web\dist\$WasmName"
if (!(Test-Path -LiteralPath $wasmSource)) { throw 'Run npm install first (onnxruntime-web is missing).' }
$tmp = Join-Path $OutDir "$WasmName.tmp"
Copy-Item -LiteralPath $wasmSource -Destination $tmp -Force
Install-Verified $tmp $WasmName $WasmSha

$modelPath = Join-Path $OutDir $ModelName
if ((Test-Path -LiteralPath $modelPath) -and ((Get-Sha $modelPath) -eq $ModelSha)) {
  Write-Host "  [OK] $ModelName already present" -ForegroundColor Green
} else {
  $tmp = "$modelPath.tmp"
  $url = "https://media.githubusercontent.com/media/opencv/opencv_zoo/$ZooCommit/models/face_detection_yunet/$ModelName"
  Invoke-WebRequest -Uri $url -OutFile $tmp -UseBasicParsing
  Install-Verified $tmp $ModelName $ModelSha
}

# Plain ASCII without a byte-order mark so every reader parses the first line the same way
$sums = "$ModelSha  $ModelName`n$WasmSha  $WasmName`n"
[System.IO.File]::WriteAllText((Join-Path $OutDir 'SHA256SUMS.txt'), $sums, [System.Text.Encoding]::ASCII)
Write-Host 'vendor/facecam is ready.' -ForegroundColor Green
