# claude-doctor.ps1 [-Fix] [-PruneOldApps]
# One command that audits the whole multi-profile Claude setup and (with -Fix) repairs the SAFE problems.
# Read-only by default. Never prints tokens. Backups are written next to anything it edits (*.bak-doctor).
#
# Checks: launch routing (claude:// router + lock, Chrome host + lock), keeper, shortcuts, registry,
# tools (Node/REA/Ghidra/JDK), MCP registrations, plugin cache integrity, settings drift between profiles,
# symlinks, JSON validity, network (single DNS resolver), gh sign-in, stale app versions, disk.
param([switch]$Fix, [switch]$PruneOldApps)

$ErrorActionPreference = 'Continue'
$Bin = Join-Path $env:USERPROFILE '.local\bin'
$Helper = Join-Path $Bin 'claude-doctor-json.js'
$Node = (Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1).Source; if (-not $Node) { $Node = 'C:\Program Files\nodejs\node.exe' }
$RegistryPath = Join-Path $env:USERPROFILE '.claude-profiles\registry.json'
$Launcher = (Get-Content (Join-Path $env:USERPROFILE '.claude-profiles\launcher.txt') -Encoding UTF8 -ErrorAction SilentlyContinue | Select-Object -First 1); if (-not $Launcher -or -not (Test-Path $Launcher)) { $Launcher = Join-Path $env:USERPROFILE '.local\bin\cc.cmd' }   # installer writes launcher.txt; otherwise Cortex cc.cmd
$HomeSettings = Join-Path $env:USERPROFILE '.claude\settings.json'
# Optional ~\.claude-profiles\doctor-config.json: { "personalTools": true } turns on the author's tool-stack checks (Ghidra, REA, MCP registrations, plugin cache).
$DoctorCfg = @{ personalTools = $false; repointStartMenu = $false }
try { $cj = Join-Path $env:USERPROFILE '.claude-profiles\doctor-config.json'; if (Test-Path $cj) { $o = Get-Content $cj -Raw -Encoding UTF8 | ConvertFrom-Json; if ($o.personalTools) { $DoctorCfg.personalTools = $true }; if ($o.repointStartMenu) { $DoctorCfg.repointStartMenu = $true } } } catch { }
$script:cOk = 0; $script:cWarn = 0; $script:cFail = 0; $script:cFix = 0

function Ok($m)   { $script:cOk++; "  [ ok ] $m" }
function Warn($m) { $script:cWarn++; "  [warn] $m" }
function Bad($m)  { $script:cFail++; "  [FAIL] $m" }
function Fixed($m){ $script:cFix++; "  [done] $m" }
function Section($t) { "`n== $t" }
$script:NoNode = -not (Test-Path $Node)
function J { if ($script:NoNode) { if ($args[0] -eq 'valid') { return 'ok' }; return $null }; & $Node $Helper @args 2>$null }

function Get-BundledCli {
    $c = Get-ChildItem 'C:\Claude\Profiles\*\claude-code\*\*\claude.exe' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($c) { return $c.FullName }
    $g = Get-Command claude -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($g) { return $g.Source }
    return $null
}

# profiles from the Cortex registry: name -> { Desktop, Config }
$Profiles = [ordered]@{}
if (Test-Path $RegistryPath) {
    $reg = Get-Content $RegistryPath -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($e in $reg.profiles.PSObject.Properties) {
        $cfg = if ($e.Value.config_dir) { [string]$e.Value.config_dir } else { Join-Path $env:USERPROFILE ".claude-profiles\$($e.Name)" }
        $Profiles[$e.Name] = [pscustomobject]@{ Desktop = [string]$e.Value.desktop_dir; Config = $cfg }
    }
}

$SettingsFiles = @([pscustomobject]@{ Name = 'home'; File = $HomeSettings }) + @($Profiles.Keys | ForEach-Object { [pscustomobject]@{ Name = $_; File = (Join-Path $Profiles[$_].Config 'settings.json') } })
if ($script:NoNode) { Warn 'Node.js was not found: JSON and settings checks are skipped (install Node LTS from https://nodejs.org)' }
Section 'Launch routing'
$handlerKey = 'HKCU:\Software\Classes\claude\shell\open\command'
$hv = (Get-ItemProperty $handlerKey -ErrorAction SilentlyContinue).'(default)'
$denyH = @((Get-Acl $handlerKey -ErrorAction SilentlyContinue).Access | Where-Object AccessControlType -eq 'Deny').Count
foreach ($f in 'claude-uri-router.ps1', 'claude-uri-router.vbs', 'claude-uri-picker.ps1', 'install-claude-uri-router.ps1') { if (Test-Path (Join-Path $Bin $f)) { Ok "$f present" } else { Bad "$f missing" } }
if ($hv -match 'claude-uri-router\.vbs' -and $denyH -gt 0) { Ok 'claude:// goes to the router and the key is locked' }
else {
    $msg = "claude:// handler not routed/locked (value: $hv, deny rules: $denyH). Optional: run install-claude-uri-router.ps1 to route sign-in links to the right profile."; if ($DoctorCfg.personalTools) { Bad $msg } else { Warn $msg }
    if ($Fix -and (Test-Path (Join-Path $env:LOCALAPPDATA 'claude-uri-router\claude-protocol-backup.reg')) -and (Test-Path (Join-Path $Bin 'install-claude-uri-router.ps1'))) { & (Join-Path $Bin 'install-claude-uri-router.ps1') | Out-Null; Fixed 're-installed router handler and lock' }
}
if ($DoctorCfg.personalTools) {   # the author's stable Chrome-extension host shim; optional elsewhere
$chromeKey = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.anthropic.claude_browser_extension'
$stableManifest = Join-Path $env:USERPROFILE '.local\claude-chrome-host\com.anthropic.claude_browser_extension.json'
$cv = (Get-ItemProperty $chromeKey -ErrorAction SilentlyContinue).'(default)'
$denyC = @((Get-Acl $chromeKey -ErrorAction SilentlyContinue).Access | Where-Object AccessControlType -eq 'Deny').Count
if (-not (Test-Path $stableManifest) -or -not (Test-Path (Join-Path $env:USERPROFILE '.local\claude-chrome-host\claude-chrome-host.cmd'))) { Bad 'Chrome host manifest/shim files missing (cannot self-repair; re-run setup)' }
elseif ($cv -eq $stableManifest -and $denyC -gt 0) { Ok 'Chrome native host uses the stable launcher and the key is locked' }
else {
    Bad "Chrome native host key not stable/locked (value: $cv, deny rules: $denyC)"
    if ($Fix) {
        $me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
        $acl = Get-Acl $chromeKey; foreach ($r in @($acl.Access | Where-Object { $_.AccessControlType -eq 'Deny' -and $_.IdentityReference.Value -eq $me })) { [void]$acl.RemoveAccessRule($r) }; Set-Acl $chromeKey $acl
        Set-ItemProperty -Path $chromeKey -Name '(default)' -Value $stableManifest
        $acl = Get-Acl $chromeKey; $acl.AddAccessRule((New-Object Security.AccessControl.RegistryAccessRule($me, 'SetValue,CreateSubKey,Delete', 'ContainerInherit', 'None', 'Deny'))); Set-Acl $chromeKey $acl
        Fixed 'restored stable Chrome host registration and lock'
    }
}
}
$keepers = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match 'claude-profile-keeper\.ps1' -and $_.CommandLine -notmatch 'SelfTest|-Once' })
$startupVbs = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\claude-profile-keeper.vbs'
$keeperWanted = (Test-Path $startupVbs) -or ($keepers.Count -gt 0) -or $DoctorCfg.personalTools   # the keeper is optional: only check it where it is in use
if (-not $keeperWanted) { Ok 'keeper not installed (optional)' }
elseif (-not (Test-Path $startupVbs)) { Warn 'keeper has no login-startup entry' } else { Ok 'keeper login-startup entry present' }
if (-not $keeperWanted) { }
elseif ($keepers.Count -eq 1) { Ok 'keeper running (1 instance)' }
elseif ($keepers.Count -gt 1) { Warn "$($keepers.Count) keeper instances running (the mutex makes extras exit; investigate if it persists)" }
else {
    Warn 'keeper is not running'
    if ($Fix -and (Test-Path $startupVbs)) { Start-Process wscript.exe -ArgumentList @('//B', '//Nologo', "`"$startupVbs`""); Fixed 'started keeper' }
}

Section 'Profiles and shortcuts'
if ($Profiles.Count -eq 0) { Bad 'no profiles in the Cortex registry' }
foreach ($n in $Profiles.Keys) { if (Test-Path $Profiles[$n].Desktop) { Ok "profile folder '$n' exists" } else { Bad "profile '$n' desktop folder missing: $($Profiles[$n].Desktop)" } }
$sh = New-Object -ComObject WScript.Shell
foreach ($l in (Get-ChildItem ([Environment]::GetFolderPath('Desktop')) -Filter 'Claude - *.lnk' -ErrorAction SilentlyContinue)) {
    $a = $sh.CreateShortcut($l.FullName).Arguments
    $t = [regex]::Match($a, 'desktop ([A-Za-z0-9_-]+)[;'']').Groups[1].Value
    if ($t -and $Profiles.Contains($t)) { Ok "$($l.BaseName) opens folder '$t'" } else { Warn "$($l.BaseName) does not point at a registered profile (target '$t')" }
}
$wsh = New-Object -ComObject WScript.Shell
$defaultProfile = (Get-Content (Join-Path $env:USERPROFILE '.claude-profiles\current_profile') -Encoding UTF8 -ErrorAction SilentlyContinue | Select-Object -First 1); if (-not $defaultProfile -or -not $Profiles.Contains($defaultProfile)) { $defaultProfile = @($Profiles.Keys)[0] }
$argless = @(Get-ChildItem "$env:APPDATA\Microsoft\Windows\Start Menu\Programs" -Recurse -Filter 'Claude.lnk' -ErrorAction SilentlyContinue | Where-Object { $wsh.CreateShortcut($_.FullName).TargetPath -match 'claude\.exe$' })
if (-not $argless.Count) { Ok "Start Menu Claude shortcuts launch a named profile" }
if ($argless.Count -and $Fix -and $DoctorCfg.repointStartMenu) {
    $icon = (Get-ChildItem "$env:LOCALAPPDATA\AnthropicClaude\app-*\claude.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName + ',0'
    foreach ($lnk in $argless) {
        $l = $wsh.CreateShortcut($lnk.FullName)
        $l.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
        $l.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -Command `"& '$($Launcher.Replace("'","''"))' desktop $defaultProfile; if (`$LASTEXITCODE -ne 0) { Write-Host 'Could not start Claude Desktop for $defaultProfile.'; pause }`""
        $l.WorkingDirectory = $env:USERPROFILE; $l.WindowStyle = 7; $l.IconLocation = $icon; $l.Save()
        Fixed "repointed $($lnk.FullName) to profile $defaultProfile"
    }
} elseif ($argless.Count -and $DoctorCfg.repointStartMenu) { Warn "$($argless.Count) Start Menu 'Claude.lnk' shortcut(s) open the DEFAULT profile (Squirrel recreates them on launch/update; -Fix repoints them to your default profile)" }

if ($DoctorCfg.personalTools) {   # Node/Ghidra/JDK/REA/MCP/plugin-cache checks: only where doctor-config.json says personalTools = true
Section 'Tools'
$gh = [Environment]::GetEnvironmentVariable('GHIDRA_INSTALL', 'User')
if ($gh -and (Test-Path "$gh\support\analyzeHeadless.bat")) { Ok "Ghidra at $gh" } else { Bad "GHIDRA_INSTALL missing or invalid ($gh)" }
$jdk = Get-ChildItem (Join-Path $env:USERPROFILE 'tools') -Directory -Filter 'jdk-25*' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($jdk -and (Test-Path "$($jdk.FullName)\bin\java.exe")) { Ok "JDK 25 at $($jdk.FullName)" } else { Bad 'JDK 25 missing under ~\tools (Ghidra 12.x needs it)' }
$reaMjs = Join-Path $env:USERPROFILE '.local\rea\npm\node_modules\rea-agents\scripts\rea.mjs'
if (Test-Path $reaMjs) { $rv = & (Join-Path $env:USERPROFILE '.local\rea\node\node.exe') $reaMjs --version 2>$null; Ok "REA $rv (private Node)" } else { Bad 'REA not installed under ~\.local\rea' }
foreach ($f in 'github-mcp-server.exe', 'github-mcp-gh.cmd', 'rea-on.cmd', 'rea-off.cmd', 'cc.cmd') { if (Test-Path (Join-Path $Bin $f)) { Ok "$f present" } else { Bad "$f missing" } }
& gh auth token *> $null
if ($LASTEXITCODE -eq 0) { Ok 'gh is signed in (GitHub MCP token source works)' } else { Bad 'gh has no usable token: run gh auth login' }

Section 'MCP servers and plugins'
$cli = Get-BundledCli
foreach ($n in $Profiles.Keys) {
    $cj = Join-Path $Profiles[$n].Config '.claude.json'
    if (-not (Test-Path $cj)) { Warn "$n has no .claude.json"; continue }
    $names = (J 'user-mcp' $cj)
    if ($names -match '(^|,)github(,|$)') { Ok "[${n}] GitHub MCP registered" }
    else {
        Bad "[${n}] GitHub MCP not registered"
        if ($Fix -and $cli) { $prev = $env:CLAUDE_CONFIG_DIR; $env:CLAUDE_CONFIG_DIR = $Profiles[$n].Config; & $cli mcp add --scope user github -- (Join-Path $Bin 'github-mcp-gh.cmd') *> $null; $env:CLAUDE_CONFIG_DIR = $prev; Fixed "[${n}] registered GitHub MCP" }
    }
    if ($names -match '(^|,)rea(,|$)') { Warn "[${n}] REA is registered globally (loads ~229 tool names every session; use rea-on per project)" }
}
$ip = Join-Path $env:USERPROFILE '.claude\plugins\installed_plugins.json'
foreach ($line in (J 'plugin-paths' $ip)) {
    $id, $path = $line -split '\|', 2
    if (Test-Path $path) { continue }
    Bad "plugin ${id}: install path missing ($path)"
    if ($Fix -and $path -match 'cache\\local-tools\\([^\\]+)\\([^\\]+)$') {
        $src = Join-Path $env:USERPROFILE ".claude\local-marketplace\plugins\$($Matches[1])"
        if (Test-Path $src) { New-Item -ItemType Directory -Force $path | Out-Null; Copy-Item "$src\*" $path -Recurse -Force; Fixed "recreated $path from local-marketplace" }
    }
}
foreach ($sf in $SettingsFiles) {
    if (-not (Test-Path $sf.File)) { continue }
    if ((J 'plugin-enabled' $sf.File 'github@claude-plugins-official') -eq 'true') {
        Warn "[$($sf.Name)] the remote GitHub plugin is enabled (its MCP fails without a token env var)"
        if ($Fix) {
            # Edit the file directly: running the CLI against a config dir also rewrites its account metadata.
            Copy-Item $sf.File "$($sf.File).bak-doctor" -Force
            if ((J 'plugin-disable' $sf.File 'github@claude-plugins-official') -eq 'changed') { Fixed "[$($sf.Name)] disabled the remote GitHub plugin" }
        }
    }
}
if (Test-Path (Join-Path $env:USERPROFILE '.claude\skills-disabled')) { Ok 'unrelated skills are quarantined in skills-disabled' }

}
Section 'Settings drift between profiles'
foreach ($sf in $SettingsFiles) {
    $name = $sf.Name; $file = $sf.File
    if (-not (Test-Path $file)) { continue }   # no settings.json yet is normal for a new profile or a fresh install
    $v = (J 'valid' $file); if ($v -ne 'ok') { Bad "$name settings.json invalid: $v"; continue }
    $gg = if ($Fix) { (J 'gg-hooks' $file 'fix') } else { (J 'gg-hooks' $file) }
    if ($gg -like 'fixed*') { Fixed "$name GateGuard: $gg" } elseif ($gg) { Warn "$name GateGuard hooks not disabled: $gg (-Fix repairs)" }
    if ($name -eq 'home') { Ok 'home settings.json valid'; continue }
    $dry = (J 'env-missing' $file)
    if ($dry) {
        Bad "$name settings.json missing env keys: $dry"
    }
    if ($Fix) {
        Copy-Item $file "$file.bak-doctor" -Force
        $chg = (J 'merge' $file $HomeSettings)
        if ($chg) { Fixed "$name settings.json: added missing baseline -> $chg" }
    } else {
        $tmp = Join-Path $env:TEMP "doctor-preview-$name.json"; Copy-Item $file $tmp -Force
        $chg = (J 'merge' $tmp $HomeSettings); Remove-Item $tmp -ErrorAction SilentlyContinue
        if ($chg) { Warn "$name settings.json lacks baseline keys that -Fix would add: $chg" } elseif (-not $dry) { Ok "$name settings.json matches the shared baseline" }
    }
}

Section 'Usage tracking and schedule'
$taskInfo = schtasks /Query /TN 'Claude Doctor Weekly' 2>$null
if ($LASTEXITCODE -eq 0) { Ok 'weekly doctor task is scheduled' } elseif ($DoctorCfg.personalTools -or (Test-Path (Join-Path $env:LOCALAPPDATA 'claude-uri-router\doctor-weekly.log'))) { Warn "scheduled task 'Claude Doctor Weekly' is missing (recreate: schtasks /Create /TN `"Claude Doctor Weekly`" /SC WEEKLY /D MON /ST 10:00 /TR `"wscript.exe //B //Nologo <bin>\claude-doctor-weekly.vbs`")" }
$wlog = Join-Path $env:LOCALAPPDATA 'claude-uri-router\doctor-weekly.log'
if (Test-Path $wlog) { $age = (New-TimeSpan -Start (Get-Item $wlog).LastWriteTime).Days; if ($age -gt 10) { Warn "weekly doctor log last written $age days ago (task not running?)" } else { Ok "weekly doctor log updated $age day(s) ago" } }
$uj = Join-Path $env:USERPROFILE '.local\claude-usage\usage.json'
if (Test-Path $uj) { $ua = (New-TimeSpan -Start (Get-Item $uj).LastWriteTime).Days; if ($ua -gt 10) { Warn "usage data is $ua days old (run: claude-usage --summary)" } else { Ok "usage data is fresh ($ua day(s))" } } else { }   # no usage report yet is normal: nothing to warn about

Section 'Auto-update policy and running versions'
$pol = (Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Claude' -ErrorAction SilentlyContinue).disableAutoUpdates
if ($pol -eq 1) { Ok 'app self-update is disabled by policy (update when you choose: claude-update / claude-app-unpack)' } else { Warn 'app self-update is NOT disabled (it can quit the app mid-work); admin fix in README-claude-setup.md' }
$newestApp = (Get-ChildItem (Join-Path $env:LOCALAPPDATA 'AnthropicClaude') -Directory -Filter 'app-*' -ErrorAction SilentlyContinue | Sort-Object CreationTime -Descending | Select-Object -First 1).Name -replace '^app-', ''
foreach ($pr in (Get-CimInstance Win32_Process -Filter "Name='claude.exe'" -ErrorAction SilentlyContinue)) {
    if ([string]$pr.CommandLine -match '--type=' -or [string]$pr.ExecutablePath -notlike '*\AnthropicClaude\app-*\claude.exe') { continue }
    $rv = [string]$pr.ExecutablePath -replace '.*\\app-([^\\]+)\\.*', '$1'
    if ($newestApp -and $rv -ne $newestApp) { Warn "a Claude window runs $rv but $newestApp is installed (restart it: claude-update <profile>)" }
}

Section 'Files, links, JSON'
foreach ($n in $Profiles.Keys) {
    foreach ($f in '.claude.json', 'settings.json') { $p1 = Join-Path $Profiles[$n].Config $f; if (Test-Path $p1) { $r = (J 'valid' $p1); if ($r -eq 'ok') { } else { Bad "$n $f invalid JSON: $r" } } }
    Get-ChildItem $Profiles[$n].Config -Force -ErrorAction SilentlyContinue | Where-Object LinkType | ForEach-Object { if (-not (Test-Path ($_.Target -join ''))) { Bad "$n broken link $($_.Name) -> $($_.Target -join '')" } }
}
Ok 'JSON and symlink scan complete'

Section 'Network and updates'
$ifAlias = 'Wi-Fi'   # the physical adapter with the best default route (tunnel/VPN adapters are skipped)
try {
    $phys = @(Get-NetAdapter -Physical -ErrorAction Stop | Where-Object Status -eq 'Up')
    $best = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction Stop | Where-Object { $phys.ifIndex -contains $_.InterfaceIndex } | Sort-Object { $_.RouteMetric + (Get-NetIPInterface -InterfaceIndex $_.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue).InterfaceMetric } | Select-Object -First 1
    if ($best) { $ifAlias = ($phys | Where-Object ifIndex -eq $best.InterfaceIndex | Select-Object -First 1).Name }
} catch { }
$dns = @(Get-DnsClientServerAddress -InterfaceAlias $ifAlias -AddressFamily IPv4 -ErrorAction SilentlyContinue | ForEach-Object { $_.ServerAddresses } | Where-Object { $_ })
$dnsFix = "Set-DnsClientServerAddress -InterfaceAlias '$ifAlias' -ServerAddresses 1.1.1.1,8.8.8.8"
if ($dns.Count -ge 2) { Ok "$ifAlias has $($dns.Count) DNS servers ($($dns -join ', '))" }
elseif ($dns.Count -eq 1) { Warn "$ifAlias has only one DNS server ($($dns -join ', ')). If it fails after sleep, add a second one (Administrator): $dnsFix" }
# Windows asks the FIRST server first and waits for its timeout: a slow first server stalls every lookup.
if ($dns.Count -ge 1) {
    $ms = [int](Measure-Command { Resolve-DnsName 'api.anthropic.com' -Server $dns[0] -DnsOnly -QuickTimeout -ErrorAction SilentlyContinue | Out-Null }).TotalMilliseconds
    if ($ms -gt 1500) { Warn "first DNS server $($dns[0]) answered in $ms ms (slow: stalls every lookup). Put a fast one first (Administrator): $dnsFix" } else { Ok "first DNS server $($dns[0]) answers in $ms ms" }
}
$base = Join-Path $env:LOCALAPPDATA 'AnthropicClaude'
if (Test-Path $base) {   # unused old Squirrel app versions (only where Claude Desktop is installed)
$inUse = @(Get-CimInstance Win32_Process -Filter "Name='claude.exe'" | ForEach-Object { if ($_.ExecutablePath -match 'app-[\d.]+') { $Matches[0] } } | Sort-Object -Unique)
$newest = (Get-ChildItem $base -Directory -Filter 'app-*' | Sort-Object { try { [version]($_.Name -replace '^app-', '') } catch { [version]'0.0' } } -Descending | Select-Object -First 1).Name
$regExe = @(); try { foreach ($rp in (Get-Content $RegistryPath -Raw -Encoding UTF8 | ConvertFrom-Json).profiles.PSObject.Properties) { if ($rp.Value.desktop_exe) { $regExe += [string]$rp.Value.desktop_exe } } } catch { }
foreach ($d in (Get-ChildItem $base -Directory -Filter 'app-*')) {
    if ($d.Name -eq $newest -or $inUse -contains $d.Name -or @($regExe | Where-Object { $_.StartsWith($d.FullName + '\', [StringComparison]::OrdinalIgnoreCase) }).Count) { continue }
    $mb = [int]((Get-ChildItem $d.FullName -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB)
    if ($PruneOldApps) { try { Remove-Item -LiteralPath $d.FullName -Recurse -Force -ErrorAction Stop; Fixed "removed unused old app version $($d.Name) ($mb MB)" } catch { Warn "could not remove $($d.Name): $($_.Exception.Message)" } }
    else { Warn "unused old app version $($d.Name) ($mb MB); run with -PruneOldApps to remove" }
}
}
$projMb = [int]((Get-ChildItem (Join-Path $env:USERPROFILE '.claude\projects') -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB)
if ($projMb -gt 3000) { Warn "~\.claude\projects is $projMb MB (very large sessions resume slowly; continue them in fresh sessions)" } else { Ok "session history $projMb MB" }

"`nSummary: $($script:cOk) ok, $($script:cWarn) warnings, $($script:cFail) failures, $($script:cFix) repairs this run."
if (-not $Fix -and ($script:cFail -gt 0 -or $script:cWarn -gt 0)) { "Run with -Fix to repair what is safe to repair automatically." }
if ($script:cFail -gt 0) { exit 1 } else { exit 0 }
