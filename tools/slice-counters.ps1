$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

# 把内嵌棋子图集（16 列 x 96px）按 TrcCounters.Index 顺序切成独立 PNG。
# 映射来自 data/counters.json（由 tools/convert.js 生成），脚本本身无需中文字面量。

$root = Split-Path -Parent $PSScriptRoot
$indexPath = Join-Path $root 'data\TrcCounters.Index.txt'
$sheetPath = Join-Path $root 'data\TrcCounters.Image.png'
$mapPath = Join-Path $root 'data\counters.json'

$json = [System.IO.File]::ReadAllText($mapPath, [System.Text.Encoding]::UTF8)
$map = $json | ConvertFrom-Json
$keys = [System.IO.File]::ReadAllLines($indexPath) | Where-Object { $_.Trim() -ne '' }
$sheet = [System.Drawing.Bitmap]::FromFile($sheetPath)

$cell = 96
$cols = 16
$i = 0
foreach ($key in $keys) {
	$key = $key.Trim()
	$rel = $map.PSObject.Properties[$key].Value
	if (-not $rel) { throw "no image mapping for $key" }
	$target = Join-Path $root ($rel -replace '/', '\')
	$dir = Split-Path -Parent $target
	if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
	$src = New-Object System.Drawing.Rectangle (($i % $cols) * $cell), ([Math]::Floor($i / $cols) * $cell), $cell, $cell
	$bmp = New-Object System.Drawing.Bitmap $cell, $cell
	$g = [System.Drawing.Graphics]::FromImage($bmp)
	$g.DrawImage($sheet, (New-Object System.Drawing.Rectangle 0, 0, $cell, $cell), $src, [System.Drawing.GraphicsUnit]::Pixel)
	$g.Dispose()
	$bmp.Save($target, [System.Drawing.Imaging.ImageFormat]::Png)
	$bmp.Dispose()
	$i++
}
$sheet.Dispose()
Write-Output "sliced $i counters"
