# claude-theme-remove.ps1 - take the theme system out and keep Claude exactly as Anthropic ships it.
#   claude-theme-remove            remove the themes everywhere (asks first)
#   claude-theme-remove -Yes       no questions
#   claude-theme-remove -DryRun    only show what would be removed
# It (1) gives every profile's own Claude Desktop build its original files back, (2) removes the /backdrop theme picker from every profile,
# (3) forgets the saved theme, and (4) stops claude-app-unpack from adding the theme layer again. Profiles, sign-ins, sessions and the kit's other
# tools (doctor, update, usage, keeper, sign-in router) are NOT touched. To bring themes back: run the kit installer again and accept the theme picker.
param([switch]$Yes, [switch]$DryRun)
$ErrorActionPreference = 'Stop'
$UserHome = $env:USERPROFILE
$CP = Join-Path $UserHome '.claude-profiles'
$Stable = Join-Path $UserHome '.local\claude-kit\mods\backdrop-themes'
$Marker = Join-Path $UserHome '.local\claude-kit\themes-off'
$Tool = Join-Path $PSScriptRoot 'claude-app-theme.ps1'
function Say($m) { Write-Host $m }
function Do-It([string]$what, [scriptblock]$act) { if ($DryRun) { Say "  (dry run) $what" } else { & $act; Say "  done: $what" } }

$profiles = @()
$rp = Join-Path $CP 'registry.json'
if (Test-Path $rp) { try { $profiles = @((Get-Content $rp -Raw -Encoding UTF8 | ConvertFrom-Json).profiles.PSObject.Properties) } catch { Say "  could not read $rp ($($_.Exception.Message)); continuing with the default folders only" } }
function ConfigOf($p) { if ($p.Value.config_dir) { return [string]$p.Value.config_dir }; return (Join-Path $CP $p.Name) }

Say 'This removes the Claude themes (the /backdrop picker, the whole-window theme layer and the saved theme).'
Say 'Claude itself, your profiles, sign-ins and sessions stay exactly as they are.'
if (-not $Yes -and -not $DryRun) { $a = Read-Host 'Remove the theme system now? (y/N)'; if ($a -notmatch '^(y|yes)$') { Say 'Nothing was changed.'; return } }
if ($DryRun) { Say 'DRY RUN: nothing will be changed.' }

$blocked = @(); $restored = 0; $notPatched = 0
Say ''; Say '== 1. Original Claude Desktop files'
foreach ($p in $profiles) {
    $exe = [string]$p.Value.desktop_exe
    if (-not ($exe -and (Test-Path -LiteralPath $exe))) { continue }
    $appDir = Split-Path -Parent $exe
    if (-not (Test-Path $Tool)) { Say "  cannot check $($p.Name): claude-app-theme.ps1 is missing"; continue }
    $st = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $Tool -AppDir $appDir -Status 2>&1 | Out-String).Trim()
    if ($st -notmatch ': applied$') { Say "  $($p.Name): no theme layer in its Claude Desktop copy ($($st -replace '^.*: ', ''))"; $notPatched++; continue }
    if ($DryRun) { Say "  (dry run) restore the original Claude Desktop files of profile $($p.Name)"; continue }
    $out = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $Tool -AppDir $appDir -Remove 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -eq 0) { Say "  done: original Claude Desktop files restored for profile $($p.Name)"; $restored++ }
    else { Say "  $($p.Name): NOT restored - $($out -replace '^.*(this build is running)', '$1')"; $blocked += $p.Name }
}

Say ''; Say '== 2. Theme picker (the /backdrop command)'
$mods = @((Join-Path $UserHome '.claude\skills\backdrop-themes'), $Stable)
foreach ($p in $profiles) { $mods += (Join-Path (ConfigOf $p) 'skills\backdrop-themes') }
foreach ($m in ($mods | Select-Object -Unique)) { if (Test-Path -LiteralPath $m) { Do-It "remove $m" { Remove-Item -LiteralPath $m -Recurse -Force } } }

Say ''; Say '== 3. Saved theme and theme logs'
$cfgs = @((Join-Path $UserHome '.claude')) + @($profiles | ForEach-Object { ConfigOf $_ })
foreach ($c in ($cfgs | Select-Object -Unique)) {
    $sd = Join-Path $c 'plugins\store'
    if (Test-Path -LiteralPath $sd) { foreach ($f in @(Get-ChildItem -LiteralPath $sd -Filter 'backdrop-themes_*.json' -File -ErrorAction SilentlyContinue)) { Do-It "forget the saved theme ($($f.FullName))" { Remove-Item -LiteralPath $f.FullName -Force } } }
}
foreach ($p in $profiles) {
    if ($blocked -contains $p.Name) { continue }   # a window that still runs the layer may be writing its log
    $dd = [string]$p.Value.desktop_dir; if (-not $dd) { continue }
    $td = Join-Path $dd 'theme'
    if (Test-Path -LiteralPath $td) { Do-It "remove the theme folder of profile $($p.Name)" { Remove-Item -LiteralPath $td -Recurse -Force } }
}

Say ''; Say '== 4. Keep it off'
Do-It 'stop claude-app-unpack from adding the theme layer again' { New-Item -ItemType Directory -Force (Split-Path -Parent $Marker) | Out-Null; [IO.File]::WriteAllText($Marker, 'themes removed by claude-theme-remove; the kit installer clears this when you install the theme picker again', (New-Object Text.UTF8Encoding($false))) }

Say ''
if ($blocked.Count) { Say ("Almost done. Close the Claude window of: {0}, then run claude-theme-remove again to restore its original files." -f ($blocked -join ', ')); exit 2 }
if ($DryRun) { Say 'Dry run finished.' } else { Say 'Themes removed. Restart any open Claude window to see the normal look. To bring themes back, run the kit installer again and accept the theme picker.' }
