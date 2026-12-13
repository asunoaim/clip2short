<#
.SYNOPSIS
  Downloads the pinned LGPL Windows FFmpeg shared build (BtbN win64-lgpl-shared)
  into vendor/ffmpeg/, strictly verifies SHA-256 integrity, and verifies via
  `ffmpeg -buildconf` that NO GPL or nonfree flags are present.

  Fails closed by default if the pinned release tag/hash cannot be fetched, so CI
  and release builds never silently ship an unpinned FFmpeg version that drifts
  from THIRD_PARTY_NOTICES.md. Pass -UseLatest explicitly for dev upgrades.
#>
[CmdletBinding()]
param(
  [string]$MirrorRepo = 'asunoaim/clip2short-windows',
  [string]$MirrorTag = 'ffmpeg-lgpl-n8.1.3-ga8029b6528',
  [string]$ReleaseTag = 'autobuild-2026-11-26-12-56',
  [string]$AssetName = 'ffmpeg-n8.1.3-41-ga8029b6528-win64-lgpl-shared-8.1.zip',
  [string]$ExpectedSha256 = '372016b1248544b4ffc290ae41c9c57e6441bd0da32068ea18032a25b7b36e08',
  [switch]$UseLatest,
  [switch]$SkipPinnedShaCheck,
  [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$RepoRoot  = Split-Path -Parent $PSScriptRoot
$VendorDir = Join-Path $RepoRoot 'vendor\ffmpeg'
$BinDir    = Join-Path $VendorDir 'bin'
$FfmpegExe = Join-Path $BinDir 'ffmpeg.exe'

function Download-File([string]$Url, [string]$OutFile) {
  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  if ($curl) {
    & curl.exe -fsSL --retry 3 --retry-delay 2 -A 'clip2short-build' -o $OutFile $Url
    if ($LASTEXITCODE -ne 0) {
      throw "curl.exe failed ($LASTEXITCODE) downloading $Url"
    }
  } else {
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $OutFile -Headers @{ 'User-Agent' = 'clip2short-build' }
  }
}

function Verify-ZipAgainstManifest([string]$ZipPath, [string]$ZipAssetName, [string]$ManifestPath, [string]$PinnedSha) {
  $actual = (Get-FileHash -LiteralPath $ZipPath -Algorithm SHA256).Hash.ToLowerInvariant()

  if ($ManifestPath -and (Test-Path -LiteralPath $ManifestPath)) {
    $lines = Get-Content -LiteralPath $ManifestPath
    $matchedLine = $lines | Where-Object { $_ -match ("^([0-9a-fA-F]{64})\s+\*?" + [regex]::Escape($ZipAssetName) + "\s*$") } | Select-Object -First 1
    if (-not $matchedLine) {
      throw "Could not find $ZipAssetName in release checksums.sha256."
    }
    $manifestSha = ($matchedLine -split '\s+')[0].ToLowerInvariant()
    if ($actual -ne $manifestSha) {
      throw "SHA-256 mismatch against checksums.sha256 for $ZipAssetName (expected $manifestSha, got $actual)."
    }
    Write-Host "Release checksums.sha256 verified: $actual" -ForegroundColor Green
  }

  if ($PinnedSha) {
    $pinned = $PinnedSha.ToLowerInvariant()
    if ($actual -ne $pinned) {
      throw "Pinned SHA-256 mismatch for $ZipAssetName (pinned $pinned, got $actual). Update ExpectedSha256 and THIRD_PARTY_NOTICES.md when intentionally upgrading FFmpeg."
    }
    Write-Host "Pinned FFmpeg SHA-256 verified: $actual" -ForegroundColor Green
  }
}

if ((Test-Path -LiteralPath $FfmpegExe) -and -not $Force) {
  Write-Host "LGPL FFmpeg already present at $FfmpegExe (use -Force to re-download)." -ForegroundColor Green
} else {
  $headers = @{ 'User-Agent' = 'clip2short-build' }
  $tmpWork = Join-Path $env:TEMP ("ffmpeg-fetch-" + [Guid]::NewGuid().ToString('N'))
  $tmpExt  = Join-Path $tmpWork 'extracted'
  New-Item -ItemType Directory -Path $tmpWork -Force | Out-Null

  try {
    $resolvedAssetName = $AssetName
    $assetUrl = $null
    $checksumsUrl = $null
    $downloadedFromMirror = $false
    $enforcePinnedSha = (-not $UseLatest) -and (-not $SkipPinnedShaCheck) -and (-not [string]::IsNullOrWhiteSpace($ExpectedSha256))
    $tmpZip = Join-Path $tmpWork $resolvedAssetName
    $tmpManifest = Join-Path $tmpWork 'checksums.sha256'

    if (-not $UseLatest) {
      # 1. Prefer our own immutable project release mirror if published
      if ($MirrorRepo -and $MirrorTag) {
        try {
          $mirrorRel = Invoke-RestMethod -Uri "https://api.github.com/repos/$MirrorRepo/releases/tags/$MirrorTag" -Headers $headers
          $mirrorAsset = $mirrorRel.assets | Where-Object { $_.name -eq $AssetName } | Select-Object -First 1
          $mirrorChecksums = $mirrorRel.assets | Where-Object { $_.name -eq 'checksums.sha256' } | Select-Object -First 1
          if ($mirrorAsset) {
            Write-Host "Using mirrored FFmpeg release $MirrorRepo@$MirrorTag..." -ForegroundColor Cyan
            $resolvedAssetName = $mirrorAsset.name
            $assetUrl = $mirrorAsset.browser_download_url
            if ($mirrorChecksums) { $checksumsUrl = $mirrorChecksums.browser_download_url }
          }
        } catch {
          # Mirror may be on a private repo or not yet published; try authenticated gh CLI next
          if (Get-Command gh -ErrorAction SilentlyContinue) {
            $prevErr = $ErrorActionPreference
            $ErrorActionPreference = 'Continue'
            & gh release download $MirrorTag --repo $MirrorRepo --pattern $AssetName --pattern 'checksums.sha256' --dir $tmpWork 2>$null | Out-Null
            $ghRc = $LASTEXITCODE
            $ErrorActionPreference = $prevErr
            if ($ghRc -eq 0 -and (Test-Path -LiteralPath $tmpZip)) {
              Write-Host "Using mirrored FFmpeg release $MirrorRepo@$MirrorTag (via gh)..." -ForegroundColor Cyan
              $downloadedFromMirror = $true
              if (-not (Test-Path -LiteralPath $tmpManifest)) { $tmpManifest = $null }
            }
          }
        }
      }

      # 2. Try pinned upstream BtbN release tag
      if (-not $downloadedFromMirror -and -not $assetUrl -and $ReleaseTag) {
        Write-Host "Checking pinned BtbN FFmpeg release ($ReleaseTag)..." -ForegroundColor Cyan
        try {
          $pinnedRel = Invoke-RestMethod -Uri "https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/tags/$ReleaseTag" -Headers $headers
          $pinnedAsset = $pinnedRel.assets | Where-Object { $_.name -eq $AssetName } | Select-Object -First 1
          $pinnedChecksums = $pinnedRel.assets | Where-Object { $_.name -eq 'checksums.sha256' } | Select-Object -First 1
          if ($pinnedAsset) {
            $resolvedAssetName = $pinnedAsset.name
            $assetUrl = $pinnedAsset.browser_download_url
            if ($pinnedChecksums) { $checksumsUrl = $pinnedChecksums.browser_download_url }
          }
        } catch {
          # Handled cleanly by fail-closed check below
        }
      }

      # Fail closed when pinned build cannot be resolved so releases never silently drift from THIRD_PARTY_NOTICES.md
      if (-not $downloadedFromMirror -and -not $assetUrl) {
        throw "Pinned FFmpeg release '$ReleaseTag' ($AssetName) was not found on $MirrorRepo@$MirrorTag or BtbN/FFmpeg-Builds. Mirror the archive to GitHub Releases or pass -UseLatest explicitly for a dev upgrade (and update ExpectedSha256 + THIRD_PARTY_NOTICES.md)."
      }
    } else {
      Write-Host "Fetching latest BtbN win64-lgpl-shared release metadata (-UseLatest)..." -ForegroundColor Yellow
      $release = Invoke-RestMethod -Uri 'https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/tags/latest' -Headers $headers
      $asset = $release.assets | Where-Object { $_.name -match '^ffmpeg-n8\.\d+-latest-win64-lgpl-shared-\d+\.\d+\.zip$' } | Select-Object -First 1
      if (-not $asset) {
        $asset = $release.assets | Where-Object { $_.name -match '^ffmpeg-n\d+\.\d+-latest-win64-lgpl-shared-\d+\.\d+\.zip$' } | Select-Object -First 1
      }
      if (-not $asset) {
        $asset = $release.assets | Where-Object { $_.name -match 'win64-lgpl-shared\.zip$' } | Select-Object -First 1
      }
      if (-not $asset) {
        throw "Could not find a win64-lgpl-shared.zip asset in BtbN/FFmpeg-Builds latest release."
      }
      $resolvedAssetName = $asset.name
      $assetUrl = $asset.browser_download_url
      $csAsset = $release.assets | Where-Object { $_.name -eq 'checksums.sha256' } | Select-Object -First 1
      if ($csAsset) { $checksumsUrl = $csAsset.browser_download_url }
      $enforcePinnedSha = $false
      $tmpZip = Join-Path $tmpWork $resolvedAssetName
    }

    if (-not $downloadedFromMirror) {
      if ($checksumsUrl) {
        Write-Host "Downloading checksums.sha256..." -ForegroundColor Cyan
        Download-File -Url $checksumsUrl -OutFile $tmpManifest
      } else {
        $tmpManifest = $null
      }

      Write-Host "Downloading $resolvedAssetName..." -ForegroundColor Cyan
      Download-File -Url $assetUrl -OutFile $tmpZip
    }

    if (-not $tmpManifest -and -not $enforcePinnedSha) {
      throw "Refusing to extract FFmpeg without checksums.sha256 or a pinned SHA-256."
    }
    Verify-ZipAgainstManifest -ZipPath $tmpZip -ZipAssetName $resolvedAssetName -ManifestPath $tmpManifest -PinnedSha $(if ($enforcePinnedSha) { $ExpectedSha256 } else { '' })

    Write-Host "Extracting to $VendorDir..." -ForegroundColor Cyan
    if (Test-Path -LiteralPath $VendorDir) { Remove-Item -LiteralPath $VendorDir -Recurse -Force }
    New-Item -ItemType Directory -Path $VendorDir -Force | Out-Null
    Expand-Archive -Path $tmpZip -DestinationPath $tmpExt -Force

    $inner = Get-ChildItem -LiteralPath $tmpExt -Directory | Select-Object -First 1
    Copy-Item -Path (Join-Path $inner.FullName '*') -Destination $VendorDir -Recurse -Force
  } finally {
    Remove-Item -LiteralPath $tmpWork -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# Commercial LGPL Compliance Gate
Write-Host "Running LGPL compliance check on $FfmpegExe..." -ForegroundColor Cyan
$conf = (& $FfmpegExe -hide_banner -buildconf 2>&1) -join "`n"
if ($conf -match '--enable-gpl' -or $conf -match '--enable-nonfree') {
  throw "COMPLIANCE GATE FAILED: FFmpeg build contains --enable-gpl or --enable-nonfree!"
}

$encoders = (& $FfmpegExe -hide_banner -encoders 2>&1) -join "`n"
$hw = @('h264_nvenc', 'h264_amf', 'h264_qsv', 'h264_mf') | Where-Object { $encoders -match $_ }
Write-Host "LGPL gate PASSED (zero GPL/nonfree flags)." -ForegroundColor Green
Write-Host "Available H.264 hardware/OS encoders: $($hw -join ', ')" -ForegroundColor Green
