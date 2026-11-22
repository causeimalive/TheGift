# Regenerate the branding icon + wordmark sets from a wide master PNG.
# Usage: .\gen_branding.ps1 <master.png> <outDir>
# Produces logo-{32..512}.png (square icon crop, left region of the master)
# and wordmark-{40..192}.png (full art, aspect preserved).
param(
  [Parameter(Mandatory = $true)][string]$Master,
  [Parameter(Mandatory = $true)][string]$OutDir
)
Add-Type -AssemblyName System.Drawing

$bmp = [System.Drawing.Bitmap]::FromFile($Master)

# --- read all pixels once via LockBits (GetPixel is far too slow at 1.5M px)
$rect = New-Object System.Drawing.Rectangle(0, 0, $bmp.Width, $bmp.Height)
$data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$stride = $data.Stride
$px = New-Object byte[] ($stride * $bmp.Height)
[System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $px, 0, $px.Length)
$bmp.UnlockBits($data)

function Get-AlphaBBox($x0, $x1) {
  $minX = $bmp.Width; $minY = $bmp.Height; $maxX = -1; $maxY = -1
  for ($y = 0; $y -lt $bmp.Height; $y++) {
    $row = $y * $stride
    for ($x = $x0; $x -lt $x1; $x++) {
      if ($px[$row + $x * 4 + 3] -gt 10) {
        if ($x -lt $minX) { $minX = $x }
        if ($x -gt $maxX) { $maxX = $x }
        if ($y -lt $minY) { $minY = $y }
        if ($y -gt $maxY) { $maxY = $y }
      }
    }
  }
  if ($maxX -lt 0) { throw "no opaque pixels in region $x0..$x1" }
  return @{ X = $minX; Y = $minY; W = $maxX - $minX + 1; H = $maxY - $minY + 1 }
}

function Save-Fit($srcRect, $w, $h, $path, [double]$margin = 0.0) {
  $dst = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($dst)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $avail = 1.0 - 2 * $margin
  $scale = [Math]::Min($avail * $w / $srcRect.W, $avail * $h / $srcRect.H)
  $dw = [int][Math]::Round($srcRect.W * $scale)
  $dh = [int][Math]::Round($srcRect.H * $scale)
  $dx = [int][Math]::Round(($w - $dw) / 2)
  $dy = [int][Math]::Round(($h - $dh) / 2)
  $g.DrawImage($bmp, (New-Object System.Drawing.Rectangle($dx, $dy, $dw, $dh)),
    (New-Object System.Drawing.Rectangle($srcRect.X, $srcRect.Y, $srcRect.W, $srcRect.H)),
    [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  $dst.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $dst.Dispose()
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

# Full art → wordmark set (content bbox, aspect preserved, no margin)
$full = Get-AlphaBBox 0 $bmp.Width
foreach ($hgt in 40, 56, 64, 80, 96, 112, 128, 168, 192) {
  $w = [int][Math]::Round($hgt * $full.W / $full.H)
  Save-Fit $full $w $hgt (Join-Path $OutDir "wordmark-$hgt.png") 0.0
  Write-Host "wordmark-$hgt.png  ${w}x$hgt"
}

# Left ~third of the master holds the tree icon → square logo set
$iconZone = [int][Math]::Round($bmp.Width / 3)
$icon = Get-AlphaBBox 0 $iconZone
# Square-ify the crop around the icon's center, then add a small margin
$side = [Math]::Max($icon.W, $icon.H)
$sqX = [Math]::Max(0, $icon.X + [int](($icon.W - $side) / 2))
$sqY = [Math]::Max(0, $icon.Y + [int](($icon.H - $side) / 2))
$sq = @{ X = $sqX; Y = $sqY; W = $side; H = $side }
foreach ($s in 32, 48, 64, 96, 128, 192, 256, 512) {
  Save-Fit $sq $s $s (Join-Path $OutDir "logo-$s.png") 0.05
  Write-Host "logo-$s.png"
}

$bmp.Dispose()
Write-Host "done -> $OutDir"
