<#
.SYNOPSIS
  Downloads pinned MIT-licensed Windows whisper.cpp binaries (ggml-org/whisper.cpp b5907)
  into vendor/whisper/, preferring the self-contained Windows Vulkan GPU bundle
  (ggml-vulkan.dll + universal CPU fallback + app-local VC++ CRT/OpenMP DLLs)
  with strict SHA-256 verification and an explicit CPU-only option.
#>
[CmdletBinding()]
param(
  [ValidateSet('auto', 'vulkan', 'cpu')]
  [string]$Backend = 'auto',
  [string]$VulkanZip = '',
  [string]$Tag = 'b5907',
  [string]$Repo = 'asunoaim/clip2short',
  [string]$ExpectedVulkanZipSha256 = '42f2a21fa53a8fa5e81e51c0c550e9ea72a9d76b201e9e3dd43c5872644924f2',
  [switch]$SkipPinnedShaCheck,
  [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$CpuAssetName = 'whisper-blas-bin-x64.zip'
$CpuDownloadUrl = "https://github.com/ggml-org/whisper.cpp/releases/download/$Tag/$CpuAssetName"
$VulkanReleaseTag = "whisper-vulkan-$Tag"
$VulkanAssetName = 'whisper-vulkan-win64.zip'


$RepoRoot   = Split-Path -Parent $PSScriptRoot
$VendorDir  = Join-Path $RepoRoot 'vendor\whisper'
$WhisperExe = Join-Path $VendorDir 'whisper-cli.exe'
$VulkanDll  = Join-Path $VendorDir 'ggml-vulkan.dll'

# Keep the detector separate from the signed-off whisper.cpp runtime manifest.
$detector = Get-Content -LiteralPath (Join-Path $RepoRoot 'src\main\silero.json') -Raw | ConvertFrom-Json
$speechDir = Join-Path $RepoRoot 'vendor\speech'
New-Item -ItemType Directory -Force -Path $speechDir | Out-Null
$model = Join-Path $speechDir $detector.fileName
if (!(Test-Path -LiteralPath $model) -or (Get-FileHash -LiteralPath $model -Algorithm SHA256).Hash -ne $detector.sha256) {
  $temp = "$model.part"
  try {
    Invoke-WebRequest -UseBasicParsing -Uri $detector.url -OutFile $temp
    if ((Get-FileHash -LiteralPath $temp -Algorithm SHA256).Hash -ne $detector.sha256) {
      throw 'Speech detector checksum mismatch.'
    }
    Move-Item -LiteralPath $temp -Destination $model -Force
  } finally {
    Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue
  }
}

function Test-HasExpectedBundle {
  if (!(Test-Path -LiteralPath $WhisperExe)) { return $false }
  if ($Backend -eq 'vulkan' -and !(Test-Path -LiteralPath $VulkanDll)) { return $false }
  return $true
}

function Copy-WhisperRuntimeFiles([string]$SourceDir, [string]$DestDir) {
  if (Test-Path -LiteralPath $DestDir) { Remove-Item -LiteralPath $DestDir -Recurse -Force }
  New-Item -ItemType Directory -Path $DestDir -Force | Out-Null

  $wantedFiles = Get-ChildItem -LiteralPath $SourceDir -Recurse -File | Where-Object {
    $_.Name -in @('whisper-cli.exe', 'whisper-vad-speech-segments.exe', 'SHA256SUMS.txt') -or
    $_.Name -like 'whisper*.dll' -or
    $_.Name -like 'ggml*.dll' -or
    $_.Name -like 'vcruntime*.dll' -or
    $_.Name -like 'vccorlib*.dll' -or
    $_.Name -like 'msvcp*.dll' -or
    $_.Name -like 'vcomp*.dll' -or
    $_.Name -like 'concrt*.dll' -or
    $_.Name -like 'libopenblas*.dll' -or
    $_.Name -like 'libgomp*.dll' -or
    $_.Name -like 'libgcc*.dll' -or
    $_.Name -like 'libstdc++*.dll' -or
    $_.Name -like 'libwinpthread*.dll' -or
    $_.Name -like 'LICENSE*'
  }

  foreach ($f in $wantedFiles) {
    Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $DestDir $f.Name) -Force
  }
}

function Verify-ZipSha256([string]$ZipPath, [string]$ShaPath, [string]$PinnedSha) {
  if (!(Test-Path -LiteralPath $ShaPath)) {
    throw "Missing required SHA-256 checksum file: $ShaPath"
  }
  $line = (Get-Content -LiteralPath $ShaPath -TotalCount 1).Trim()
  if ($line -notmatch '^([0-9a-fA-F]{64})\b') {
    throw "Invalid SHA-256 checksum format in $ShaPath"
  }
  $expected = $Matches[1].ToLowerInvariant()
  $actual = (Get-FileHash -LiteralPath $ZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $expected) {
    throw "SHA-256 mismatch for $ZipPath (expected $expected, got $actual)."
  }
  if ($PinnedSha -and ($Tag -eq 'b5907')) {
    $pinned = $PinnedSha.ToLowerInvariant()
    if ($actual -ne $pinned) {
      throw "Pinned SHA-256 mismatch for $ZipPath (pinned $pinned, got $actual). Update ExpectedVulkanZipSha256 if intentionally upgrading the bundle."
    }
  }
  Write-Host "Zip SHA-256 verified: $actual" -ForegroundColor Green
}

function Verify-ExtractedSha256Sums([string]$ExtractDir) {
  $sumsFile = Get-ChildItem -LiteralPath $ExtractDir -Recurse -File -Filter 'SHA256SUMS.txt' | Select-Object -First 1
  if (!$sumsFile) {
    throw "Vulkan bundle is missing required SHA256SUMS.txt manifest."
  }
  $baseDir = $sumsFile.DirectoryName
  $entries = Get-Content -LiteralPath $sumsFile.FullName | Where-Object { $_.Trim().Length -gt 0 }
  if ($entries.Count -eq 0) {
    throw "SHA256SUMS.txt is empty."
  }
  $verified = 0
  foreach ($entry in $entries) {
    if ($entry -notmatch '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
      throw "Malformed SHA256SUMS.txt entry: $entry"
    }
    $expected = $Matches[1].ToLowerInvariant()
    $relName = $Matches[2].Trim()
    $targetPath = Join-Path $baseDir $relName
    if (!(Test-Path -LiteralPath $targetPath)) {
      throw "File listed in SHA256SUMS.txt is missing: $relName"
    }
    $actual = (Get-FileHash -LiteralPath $targetPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $expected) {
      throw "SHA-256 mismatch for extracted file $relName (expected $expected, got $actual)."
    }
    $verified++
  }
  Write-Host "Verified $verified files against SHA256SUMS.txt" -ForegroundColor Green
}

function Get-VulkanZip([string]$OutDir) {
  $url = "https://github.com/$Repo/releases/download/$VulkanReleaseTag/$VulkanAssetName"
  $zip = Join-Path $OutDir $VulkanAssetName
  Write-Host "Downloading $VulkanAssetName from $Repo..." -ForegroundColor Cyan
  Invoke-WebRequest -UseBasicParsing -Uri "$url.sha256" -OutFile "$zip.sha256"
  Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip
  Verify-ZipSha256 $zip "$zip.sha256" $ExpectedVulkanZipSha256
  return $zip
}

if ((Test-HasExpectedBundle) -and -not $Force) {
  $modeLabel = if (Test-Path -LiteralPath $VulkanDll) { 'Vulkan GPU + CPU' } else { 'CPU (OpenBLAS)' }
  Write-Host "whisper.cpp ($Tag, $modeLabel) already present at $WhisperExe (use -Force to re-download)." -ForegroundColor Green
} else {
  $tmpWork = Join-Path $env:TEMP ("whisper-fetch-" + [Guid]::NewGuid().ToString('N'))
  $tmpExt = Join-Path $tmpWork 'extracted'
  New-Item -ItemType Directory -Path $tmpWork -Force | Out-Null

  try {
    $zipToExtract = $null
    $resolvedBackend = $Backend

    if ($VulkanZip) {
      if (!(Test-Path -LiteralPath $VulkanZip)) {
        throw "Specified -VulkanZip not found: $VulkanZip"
      }
      $zipToExtract = (Resolve-Path -LiteralPath $VulkanZip).Path
      $siblingSha = "$zipToExtract.sha256"
      if (Test-Path -LiteralPath $siblingSha) {
        Verify-ZipSha256 $zipToExtract $siblingSha $(if ($SkipPinnedShaCheck) { '' } else { $ExpectedVulkanZipSha256 })
      } elseif (-not $SkipPinnedShaCheck -and $ExpectedVulkanZipSha256 -and ($Tag -eq 'b5907')) {
        $actual = (Get-FileHash -LiteralPath $zipToExtract -Algorithm SHA256).Hash.ToLowerInvariant()
        $pinned = $ExpectedVulkanZipSha256.ToLowerInvariant()
        if ($actual -ne $pinned) {
          throw "Pinned SHA-256 mismatch for local -VulkanZip $zipToExtract (pinned $pinned, got $actual). Pass -SkipPinnedShaCheck only for custom local builds."
        }
        Write-Host "Local zip pinned SHA-256 verified: $actual" -ForegroundColor Green
      }
      $resolvedBackend = 'vulkan'
    } elseif ($Backend -in @('auto', 'vulkan')) {
      $zipToExtract = Get-VulkanZip $tmpWork
      $resolvedBackend = 'vulkan'
    }

    if ($resolvedBackend -eq 'cpu') {
      $headers = @{ 'User-Agent' = 'clip2short-build' }
      $zipToExtract = Join-Path $tmpWork $CpuAssetName
      Write-Host "Downloading ggml-org/whisper.cpp $Tag ($CpuAssetName)..." -ForegroundColor Cyan
      Invoke-WebRequest -Uri $CpuDownloadUrl -OutFile $zipToExtract -Headers $headers
    }

    Write-Host "Extracting runtime binaries ($resolvedBackend) to $VendorDir..." -ForegroundColor Cyan
    Expand-Archive -Path $zipToExtract -DestinationPath $tmpExt -Force

    if ($resolvedBackend -eq 'vulkan') {
      Verify-ExtractedSha256Sums $tmpExt
    }

    Copy-WhisperRuntimeFiles -SourceDir $tmpExt -DestDir $VendorDir

    if ($resolvedBackend -eq 'vulkan') {
      if (!(Test-Path -LiteralPath $VulkanDll)) {
        throw "Extracted Vulkan bundle did not contain ggml-vulkan.dll!"
      }
      foreach ($reqDll in @(
        'vcruntime140.dll',
        'vcruntime140_1.dll',
        'msvcp140.dll',
        'msvcp140_1.dll',
        'msvcp140_2.dll',
        'concrt140.dll',
        'vcomp140.dll'
      )) {
        if (!(Test-Path -LiteralPath (Join-Path $VendorDir $reqDll))) {
          throw "Extracted Vulkan bundle is missing required VC++ runtime DLL: $reqDll"
        }
      }
    }
  } finally {
    Remove-Item -LiteralPath $tmpWork -Recurse -Force -ErrorAction SilentlyContinue
  }
}

if (!(Test-Path -LiteralPath $WhisperExe)) {
  throw "whisper-cli.exe was not found in $VendorDir after extraction."
}

Write-Host "Running smoke check on $WhisperExe..." -ForegroundColor Cyan
$prevErr = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$helpOut = (& $WhisperExe --help 2>&1 | Out-String)
$ErrorActionPreference = $prevErr
if ($helpOut -notmatch '--dtw' -or $helpOut -notmatch '-ojf') {
  throw "Smoke check failed: whisper-cli.exe did not report expected --dtw / -ojf options."
}

$hasVulkan = Test-Path -LiteralPath $VulkanDll
$vadExe = Join-Path $VendorDir 'whisper-vad-speech-segments.exe'
$hasVad = Test-Path -LiteralPath $vadExe

if ($hasVulkan) {
  $prevErr = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $probeOut = (& $WhisperExe -m $WhisperExe -f $WhisperExe 2>&1 | Out-String)
  $ErrorActionPreference = $prevErr
  $vkLines = $probeOut -split "`r?`n" | Where-Object { $_ -match 'ggml_vulkan:' }
  if ($vkLines) {
    Write-Host "Detected Vulkan devices:" -ForegroundColor Cyan
    $vkLines | ForEach-Object { Write-Host "  $_" }
  }
}

Write-Host "whisper.cpp ($Tag) ready. Vulkan GPU: $hasVulkan | VAD CLI: $hasVad" -ForegroundColor Green
