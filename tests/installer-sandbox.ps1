# installer-sandbox.ps1 - tests for Install-ClaudeKit.ps1 on a fake PC: USERPROFILE, APPDATA and LOCALAPPDATA point into a temporary folder and
# CLAUDE_KIT_SANDBOX=1 makes the installer skip PATH, registry, Startup, the scheduled task and downloads. Nothing real is touched.
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\installer-sandbox.ps1
param([string]$Kit = (Split-Path -Parent $PSScriptRoot))
$ErrorActionPreference = 'Stop'
if (-not (Test-Path (Join-Path $Kit 'Install-ClaudeKit.ps1'))) { $Kit = Join-Path (Split-Path -Parent $PSScriptRoot) 'claude-profile-kit' }   # repo layout: kit files at the top
$inst = Join-Path $Kit 'Install-ClaudeKit.ps1'
$script:fail = 0; $script:n = 0
function Check([string]$name, $ok, $detail) { $script:n++; if ($ok) { "  PASS  $name" } else { "  [FAIL] $name :: $detail"; $script:fail++ } }
$mods = 'backdrop-themes', 'cache-keeper', 'goal-meter', 'collision-guard'
function New-Fake([string]$tag) { $r = Join-Path $env:TEMP ("kit-test-$tag-" + [guid]::NewGuid().ToString('N').Substring(0, 6)); New-Item -ItemType Directory -Force "$r\AppData\Local", "$r\AppData\Roaming" | Out-Null; return $r }
function Run-Installer([string]$r, [string]$argText) {
    & powershell -NoProfile -ExecutionPolicy Bypass -Command "`$env:USERPROFILE='$r'; `$env:APPDATA='$r\AppData\Roaming'; `$env:LOCALAPPDATA='$r\AppData\Local'; `$env:CLAUDE_KIT_SANDBOX='1'; & '$inst' $argText" 2>&1 | Out-String
}
$ws = New-Object -ComObject WScript.Shell

# ---- fresh install
$r1 = New-Fake 'a'
$sm = "$r1\AppData\Roaming\Microsoft\Windows\Start Menu\Programs"; New-Item -ItemType Directory -Force $sm | Out-Null
$l = $ws.CreateShortcut("$sm\Claude.lnk"); $l.TargetPath = 'C:\Claude\App\Claude.exe'; $l.Save()
$o = Run-Installer $r1 '-Yes'
Check 'fresh install finishes' ($o -match 'Finished') $o
foreach ($m in $mods) {
    Check "$m reaches the shared skills folder" (Test-Path "$r1\.claude\skills\$m\hooks\hooks.json") ''
    Check "$m reaches the new profile" (Test-Path "$r1\.claude-profiles\main\skills\$m\hooks\hooks.json") ''
    Check "$m has a copy for later profiles" (Test-Path "$r1\.local\claude-kit\mods\$m\hooks\hooks.json") ''
}
Check 'no generated type folders are installed' (-not (Get-ChildItem "$r1\.claude\skills" -Recurse -Directory -Filter types -ErrorAction SilentlyContinue | ? { $_.FullName -match '\.claude-plugin' })) 'a .claude-plugin\types folder was copied'
Check 'the plain Claude Start Menu entry is moved out' (-not (Test-Path "$sm\Claude.lnk")) ''
Check 'the moved entry is kept, not deleted' (@(Get-ChildItem "$r1\.local\claude-kit\hidden-shortcuts" -Filter *.lnk -ErrorAction SilentlyContinue).Count -eq 1) ''

# ---- second run changes nothing
$o2 = Run-Installer $r1 '-Yes'
Check 'a second run installs no script again' (-not ($o2 -match 'done: install (claude|app-theme)')) ''

# ---- uninstall
$o3 = Run-Installer $r1 '-Uninstall -Yes'
$left = Get-ChildItem $r1 -Recurse -Force -File | ForEach-Object { $_.FullName.Substring($r1.Length + 1) } | Where-Object { $_ -notmatch '^AppData\\Local\\(Microsoft|Temp)|registry\.json|current_profile|Programs\\Claude\.lnk' }
Check 'uninstall leaves no kit files behind' (-not $left) ($left -join '; ')
Check 'uninstall puts the plain Claude entry back' (Test-Path "$sm\Claude.lnk") ''
Remove-Item $r1 -Recurse -Force -Confirm:$false -ErrorAction SilentlyContinue

# ---- a profile whose skills folder links to the shared one
$r2 = New-Fake 'b'
New-Item -ItemType Directory -Force "$r2\.claude\skills", "$r2\.claude-profiles\main" | Out-Null
cmd /c mklink /J "$r2\.claude-profiles\main\skills" "$r2\.claude\skills" | Out-Null
$o4 = Run-Installer $r2 '-Yes'
Check 'linked skills folder: install finishes' ($o4 -match 'Finished') $o4
foreach ($m in $mods) { Check "linked skills folder: $m is installed once" (@(Get-ChildItem "$r2\.claude\skills\$m" -Recurse -File).Count -ge 4) '' }
(Get-Item "$r2\.claude-profiles\main\skills" -Force).Delete()
Remove-Item $r2 -Recurse -Force -Confirm:$false -ErrorAction SilentlyContinue

# ---- an existing profile without its own build: -Yes must not start a download
$r3 = New-Fake 'c'
New-Item -ItemType Directory -Force "$r3\AppData\Local\AnthropicClaude", "$r3\.claude-profiles" | Out-Null
'{"profiles":{"work":{"config_dir":null,"desktop_dir":"x","surfaces":["desktop"]}}}' | Set-Content "$r3\.claude-profiles\registry.json"
$o5 = Run-Installer $r3 '-Yes'
Check '-Yes does not start the own-build download for an existing profile' (-not ($o5 -match 'download and set up the own build')) ''
Check 'the existing profile still gets the mods' (Test-Path "$r3\.claude-profiles\work\skills\cache-keeper\hooks\hooks.json") ''
Remove-Item $r3 -Recurse -Force -Confirm:$false -ErrorAction SilentlyContinue

# ---- dry run
$r4 = New-Fake 'd'
$o6 = Run-Installer $r4 '-Yes -DryRun'
Check 'a dry run creates no files' (@(Get-ChildItem $r4 -Recurse -File -ErrorAction SilentlyContinue | ? { $_.FullName -notmatch 'AppData' }).Count -eq 0) ''
Remove-Item $r4 -Recurse -Force -Confirm:$false -ErrorAction SilentlyContinue

"$($script:n) checks, $($script:fail) failed"
if ($script:fail) { exit 1 }
