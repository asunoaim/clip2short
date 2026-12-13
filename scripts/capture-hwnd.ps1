param(
  [Parameter(Mandatory = $true)][long]$Hwnd,
  [Parameter(Mandatory = $true)][string]$OutDir
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (!(Test-Path -LiteralPath $OutDir)) {
  New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class HwndCapture {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);

    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);
}
"@

$ptr = [IntPtr]$Hwnd
# Visible bounds (DWM extended frame) exclude the invisible resize borders that
# Windows adds around resizable frameless windows (Electron 43+ uses these).
$winRect = New-Object HwndCapture+RECT
[HwndCapture]::GetWindowRect($ptr, [ref]$winRect) | Out-Null
$rect = New-Object HwndCapture+RECT
$dwmRes = [HwndCapture]::DwmGetWindowAttribute($ptr, 9, [ref]$rect, [System.Runtime.InteropServices.Marshal]::SizeOf($rect))
if ($dwmRes -ne 0 -or ($rect.Right - $rect.Left) -le 0) {
  $rect = $winRect
}

$w = $rect.Right - $rect.Left
$h = $rect.Bottom - $rect.Top
if ($w -le 0 -or $h -le 0) { throw "Invalid HWND bounds: ${w}x${h}" }

# PrintWindow renders the whole window rect (including invisible borders), so
# render at full window size first and then crop to the visible bounds.
$winW = [Math]::Max($w, $winRect.Right - $winRect.Left)
$winH = [Math]::Max($h, $winRect.Bottom - $winRect.Top)
$offX = [Math]::Max(0, $rect.Left - $winRect.Left)
$offY = [Math]::Max(0, $rect.Top - $winRect.Top)

$fullBmp = New-Object System.Drawing.Bitmap($w, $h)
$gFull = [System.Drawing.Graphics]::FromImage($fullBmp)
$rawBmp = New-Object System.Drawing.Bitmap($winW, $winH)
$gRaw = [System.Drawing.Graphics]::FromImage($rawBmp)
$hdc = $gRaw.GetHdc()
$ok = [HwndCapture]::PrintWindow($ptr, $hdc, 2)
$gRaw.ReleaseHdc($hdc)
$gRaw.Dispose()
if ($ok) {
  $gFull.DrawImage($rawBmp, (New-Object System.Drawing.Rectangle(0, 0, $w, $h)), (New-Object System.Drawing.Rectangle($offX, $offY, $w, $h)), [System.Drawing.GraphicsUnit]::Pixel)
} else {
  $gFull.CopyFromScreen($rect.Left, $rect.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
}
$rawBmp.Dispose()
$gFull.Dispose()

$fullPath = Join-Path $OutDir 'window.png'
$fullBmp.Save($fullPath, [System.Drawing.Imaging.ImageFormat]::Png)

$zoomBmp = New-Object System.Drawing.Bitmap(720, 112)
$gZoom = [System.Drawing.Graphics]::FromImage($zoomBmp)
$gZoom.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
$gZoom.DrawImage($fullBmp, (New-Object System.Drawing.Rectangle(0, 0, 360, 112)), (New-Object System.Drawing.Rectangle(0, 0, 180, 56)), [System.Drawing.GraphicsUnit]::Pixel)
$gZoom.DrawImage($fullBmp, (New-Object System.Drawing.Rectangle(360, 0, 360, 112)), (New-Object System.Drawing.Rectangle(($w - 180), 0, 180, 56)), [System.Drawing.GraphicsUnit]::Pixel)
$gZoom.Dispose()

$zoomPath = Join-Path $OutDir 'titlebar-zoom.png'
$zoomBmp.Save($zoomPath, [System.Drawing.Imaging.ImageFormat]::Png)
$zoomBmp.Dispose()
$fullBmp.Dispose()
