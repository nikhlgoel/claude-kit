# claude-profile-icon.ps1 - draws the Claude starburst mark in a color chosen from the first letter of a name, as a multi-size .ico
#   claude-profile-icon -Name Alex -Out C:\path\alex.ico [-From '#3b82f6' -To '#172554'] [-Png preview.png] [-Sheet sheet.png]
# The mark is the same uneven radial starburst as Claude's own icon; only the color changes: each letter A-Z has its own curated color
# (N = deep navy blue, D = violet, ...). Names that do not start with a letter get Claude's own orange. -From/-To override the two ends of the gradient.
# Transparent background, soft shadow and glow for depth. Windows PowerShell 5.1 + System.Drawing only; nothing is downloaded.
param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$Out,
    [string]$From,
    [string]$To,
    [string]$Png,
    [string]$Sheet   # optional: write a contact sheet A-Z (for choosing colors)
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

# one curated base color per letter (mid tone); the gradient runs from a light tint to a deep shade of it
$Palette = @{
    A = '#be123c'; B = '#1d4ed8'; C = '#0e7490'; D = '#6d28d9'; E = '#047857'; F = '#c2410c'; G = '#15803d'; H = '#be185d'; I = '#4338ca'
    J = '#a16207'; K = '#0f766e'; L = '#4d7c0f'; M = '#7e22ce'; N = '#1e40af'; O = '#ea580c'; P = '#a21caf'; Q = '#5b21b6'; R = '#b91c1c'
    S = '#0369a1'; T = '#115e59'; U = '#6b21a8'; V = '#9f1239'; W = '#2563eb'; X = '#334155'; Y = '#ca8a04'; Z = '#475569'
}
function ConvertFrom-Hex([string]$h) {
    if ($h -notmatch '^#?([0-9a-fA-F]{6})$') { throw "bad color '$h' (use #rrggbb)" }
    $v = [Convert]::ToInt32($Matches[1], 16); [System.Drawing.Color]::FromArgb(($v -shr 16) -band 255, ($v -shr 8) -band 255, $v -band 255)
}
function Mix([System.Drawing.Color]$c, [System.Drawing.Color]$to, [double]$f) { [System.Drawing.Color]::FromArgb([int]($c.R + ($to.R - $c.R) * $f), [int]($c.G + ($to.G - $c.G) * $f), [int]($c.B + ($to.B - $c.B) * $f)) }
function Get-FirstLetter([string]$text) {
    $text = $text.Trim(); if (-not $text) { return $null }
    $d = $text.Substring(0, 1).Normalize([Text.NormalizationForm]::FormD)      # strip accents: U-umlaut becomes U
    $l = $d.Substring(0, 1).ToUpperInvariant()
    if ($l -match '^[A-Z]$') { return $l } else { return $null }
}
function Get-Colors([string]$text) {
    if ($From -and $To) { return @{ Light = (ConvertFrom-Hex $From); Deep = (ConvertFrom-Hex $To) } }
    $l = Get-FirstLetter $text
    $base = if ($l) { ConvertFrom-Hex $Palette[$l] } else { ConvertFrom-Hex '#d97757' }   # Claude's own orange for non-letters
    @{ Light = (Mix $base ([System.Drawing.Color]::White) 0.22); Deep = (Mix $base ([System.Drawing.Color]::Black) 0.55) }
}

# deterministic pseudo-random so each letter has its own slightly different (but always Claude-like) burst
function New-Rng([int]$seed) { $s = $seed; { $script:s2 = ($script:s2 * 1103515245 + 12345) % 2147483648; $script:s2 / 2147483648.0 }.GetNewClosure() }

function New-Burst([int]$S, [string]$nm) {
    $col = Get-Colors $nm
    $letter = Get-FirstLetter $nm; $seed = if ($letter) { [int][char]$letter } else { 67 }
    $script:s2 = $seed * 7919
    $rnd = { $script:s2 = ($script:s2 * 1103515245 + 12345) % 2147483648; $script:s2 / 2147483648.0 }
    $bmp = New-Object System.Drawing.Bitmap $S, $S, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'; $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'; $g.CompositingQuality = 'HighQuality'
    $g.Clear([System.Drawing.Color]::Transparent)
    $u = $S / 512.0; $cx = 256 * $u; $cy = 250 * $u; $rad = 222 * $u
    # the rays: uneven lengths, slightly uneven spacing, slender and tapered, like the original mark
    $count = 12; $rays = @()
    for ($i = 0; $i -lt $count; $i++) {
        $ang = ($i * 360.0 / $count + ((& $rnd) - 0.5) * 12) * [Math]::PI / 180
        $len = $rad * (0.60 + 0.40 * [Math]::Pow((& $rnd), 0.75))
        $rays += [pscustomobject]@{ Ang = $ang; Len = $len; Base = (0.150 + 0.025 * (& $rnd)) * $rad; Tip = (0.066 + 0.016 * (& $rnd)) * $rad }
    }
    $coreR = 0.25 * $rad
    # all shapes of the mark as separate paths, so the SAME fill can be painted for each (no winding-rule holes, no outlines)
    function Get-Shapes([double]$dx, [double]$dy, [double]$grow) {
        $list = New-Object System.Collections.Generic.List[System.Drawing.Drawing2D.GraphicsPath]
        foreach ($ry in $rays) {
            $dxu = [Math]::Cos($ry.Ang); $dyu = [Math]::Sin($ry.Ang); $nx = -$dyu; $ny = $dxu
            $r0 = 0.0
            $bx = $cx + $dx + $dxu * $r0; $by = $cy + $dy + $dyu * $r0
            $tx = $cx + $dx + $dxu * ($ry.Len + $grow); $ty = $cy + $dy + $dyu * ($ry.Len + $grow)
            $wb = $ry.Base + $grow; $wt = $ry.Tip + $grow
            $p = New-Object System.Drawing.Drawing2D.GraphicsPath
            $p.AddPolygon([System.Drawing.PointF[]]@(
                (New-Object System.Drawing.PointF ([single]($bx + $nx * $wb)), ([single]($by + $ny * $wb))),
                (New-Object System.Drawing.PointF ([single]($tx + $nx * $wt)), ([single]($ty + $ny * $wt))),
                (New-Object System.Drawing.PointF ([single]($tx - $nx * $wt)), ([single]($ty - $ny * $wt))),
                (New-Object System.Drawing.PointF ([single]($bx - $nx * $wb)), ([single]($by - $ny * $wb)))))
            $list.Add($p)
            $e = New-Object System.Drawing.Drawing2D.GraphicsPath; $e.AddEllipse([single]($tx - $wt), [single]($ty - $wt), [single](2 * $wt), [single](2 * $wt)); $list.Add($e)
        }
        $c = New-Object System.Drawing.Drawing2D.GraphicsPath; $c.AddEllipse([single]($cx + $dx - $coreR - $grow), [single]($cy + $dy - $coreR - $grow), [single](2 * ($coreR + $grow)), [single](2 * ($coreR + $grow))); $list.Add($c)
        return $list
    }
    function Paint-Shapes($shapes, $brush) { foreach ($sh in $shapes) { $g.FillPath($brush, $sh) } }
    function Free-Shapes($shapes) { foreach ($sh in $shapes) { $sh.Dispose() } }
    # 1. soft contact shadow
    foreach ($k in 1..4) { $sd = Get-Shapes (3 * $u) (8 * $u) ($k * 2.2 * $u); $b0 = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(14, 10, 10, 20)); Paint-Shapes $sd $b0; $b0.Dispose(); Free-Shapes $sd }
    # 2. outer glow in the light tint
    foreach ($k in 3..1) { $gl = Get-Shapes 0 0 ($k * 2.0 * $u); $b1 = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(9, $col.Light)); Paint-Shapes $gl $b1; $b1.Dispose(); Free-Shapes $gl }
    # 3. the body: one gradient for every shape, light at the upper left, deep at the lower right
    $rect = New-Object System.Drawing.RectangleF ([single]($cx - $rad)), ([single]($cy - $rad)), ([single](2 * $rad)), ([single](2 * $rad))
    $lg = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, $col.Light, $col.Deep, 52.0
    $body = Get-Shapes 0 0 0; Paint-Shapes $body $lg; $lg.Dispose()
    # 4. shading, clipped to the mark itself: bright sheen upper-left, darker rim lower-right, glassy core
    $region = New-Object System.Drawing.Region ($body[0]); for ($j = 1; $j -lt $body.Count; $j++) { $region.Union($body[$j]) }
    $g.SetClip($region, [System.Drawing.Drawing2D.CombineMode]::Replace)
    $sheen = New-Object System.Drawing.Drawing2D.GraphicsPath; $sheen.AddEllipse([single]($cx - 1.05 * $rad), [single]($cy - 1.05 * $rad), [single](2.1 * $rad), [single](2.1 * $rad))
    $pgb = New-Object System.Drawing.Drawing2D.PathGradientBrush $sheen
    $pgb.CenterPoint = New-Object System.Drawing.PointF ([single]($cx - 0.35 * $rad)), ([single]($cy - 0.40 * $rad))
    $pgb.CenterColor = [System.Drawing.Color]::FromArgb(48, 255, 255, 255)
    $pgb.SurroundColors = [System.Drawing.Color[]]@([System.Drawing.Color]::FromArgb(95, (Mix $col.Deep ([System.Drawing.Color]::Black) 0.45)))
    $g.FillPath($pgb, $sheen); $pgb.Dispose(); $sheen.Dispose()
    $g.ResetClip(); $region.Dispose(); Free-Shapes $body
    $g.Dispose(); return $bmp
}
function Write-Ico([System.Drawing.Bitmap]$master, [string]$path) {
    $frames = @()
    foreach ($s in 256, 128, 64, 48, 32, 24, 16) {
        $b = New-Object System.Drawing.Bitmap $s, $s, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $gg = [System.Drawing.Graphics]::FromImage($b); $gg.InterpolationMode = 'HighQualityBicubic'; $gg.SmoothingMode = 'HighQuality'; $gg.PixelOffsetMode = 'HighQuality'; $gg.CompositingQuality = 'HighQuality'
        $gg.Clear([System.Drawing.Color]::Transparent); $gg.DrawImage($master, 0, 0, $s, $s); $gg.Dispose()
        $ms = New-Object System.IO.MemoryStream; $b.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); $frames += [pscustomobject]@{ Size = $s; Bytes = $ms.ToArray() }; $ms.Dispose(); $b.Dispose()
    }
    $dir = Split-Path -Parent $path; if ($dir) { New-Item -ItemType Directory -Force $dir | Out-Null }
    $fs = [System.IO.File]::Create($path); $bw = New-Object System.IO.BinaryWriter $fs
    $bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$frames.Count)
    $off = 6 + 16 * $frames.Count
    foreach ($f in $frames) { $dim = if ($f.Size -ge 256) { 0 } else { $f.Size }; $bw.Write([byte]$dim); $bw.Write([byte]$dim); $bw.Write([byte]0); $bw.Write([byte]0); $bw.Write([uint16]1); $bw.Write([uint16]32); $bw.Write([uint32]$f.Bytes.Length); $bw.Write([uint32]$off); $off += $f.Bytes.Length }
    foreach ($f in $frames) { $bw.Write($f.Bytes) }
    $bw.Flush(); $bw.Dispose(); $fs.Dispose()
}

$master = New-Burst 512 $Name
if ($Png) { $master.Save($Png, [System.Drawing.Imaging.ImageFormat]::Png) }
Write-Ico $master $Out
$master.Dispose()
if ($Sheet) {
    $cell = 128; $sh = New-Object System.Drawing.Bitmap (13 * $cell), (2 * $cell + 0), ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $gs = [System.Drawing.Graphics]::FromImage($sh); $gs.Clear([System.Drawing.Color]::FromArgb(255, 32, 32, 36)); $gs.InterpolationMode = 'HighQualityBicubic'
    $i = 0; foreach ($l in [char[]]'ABCDEFGHIJKLMNOPQRSTUVWXYZ') { $m = New-Burst 256 ([string]$l); $gs.DrawImage($m, ($i % 13) * $cell, [int][Math]::Floor($i / 13) * $cell, $cell, $cell); $m.Dispose(); $i++ }
    $gs.Dispose(); $sh.Save($Sheet, [System.Drawing.Imaging.ImageFormat]::Png); $sh.Dispose()
}
"icon written: $Out ($([math]::Round((Get-Item $Out).Length / 1KB)) KB)"
