# claude-update.ps1 - restart Claude Desktop profiles on the newest installed version, or just check.
#   claude-update [<profile>|all] [-Check] [-Force] [-DryRun]
# <profile> is a profile name (see: claude-desktop-profile list; optional ~\.claude-profiles\display-names.json can map shortcut names).
#   claude-update all        restart every profile that runs an older version than the one installed (profiles with their own build are handed to claude-app-unpack)
#   claude-update <name>     same, one profile only
#   -Check                   only report versions; changes nothing.   -Force: restart even if current.   -DryRun: show what would happen.
# The shared (Squirrel) install cannot take builds that ship only as an MSIX; for those run:  claude-app-unpack <profile>
# Running profiles you target are closed (their running sessions end).
# Optional, OFF unless ~\.claude-profiles\doctor-config.json says so:  "repointStartMenu": true   points Start Menu "Claude" entries at your default profile,
#                                                                       "archiveDefaultProfile": true   moves a recreated %APPDATA%\Claude out of the way (never deletes).
param([Parameter(Position = 0)][string]$Target = 'all', [switch]$Check, [switch]$Force, [switch]$DryRun)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$AppBase = Join-Path $env:LOCALAPPDATA 'AnthropicClaude'
$Launcher = (Get-Content (Join-Path $env:USERPROFILE '.claude-profiles\launcher.txt') -Encoding UTF8 -ErrorAction SilentlyContinue | Select-Object -First 1); if (-not $Launcher -or -not (Test-Path $Launcher)) { $Launcher = Join-Path $env:USERPROFILE '.local\bin\cc.cmd' }   # installer writes launcher.txt; otherwise Cortex cc.cmd
$Cc = $Launcher
$RegistryPath = if ($env:CLAUDE_PROFILES_REGISTRY) { $env:CLAUDE_PROFILES_REGISTRY } else { Join-Path $env:USERPROFILE '.claude-profiles\registry.json' }
$LogDir = Join-Path $env:LOCALAPPDATA 'claude-uri-router'; New-Item -ItemType Directory -Force $LogDir | Out-Null
$LogFile = Join-Path $LogDir 'update.log'
function Say($m) { Write-Host $m; try { Add-Content $LogFile -Encoding UTF8 ("{0:s} {1}" -f (Get-Date), $m) } catch { } }
function Die($m) { Say "ERROR: $m"; exit 1 }
function Stop-Tree([int]$ProcId) { $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'; try { & taskkill.exe /PID $ProcId /T /F *> $null } catch { } finally { $ErrorActionPreference = $old } }
function Read-Json([string]$path) { if (Test-Path $path) { try { return (Get-Content $path -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { } }; return $null }
$Opt = Read-Json (Join-Path $env:USERPROFILE '.claude-profiles\doctor-config.json')
$RepointStartMenu = [bool]($Opt -and $Opt.repointStartMenu); $ArchiveDefault = [bool]($Opt -and $Opt.archiveDefaultProfile)

# Names come from the profile registry. Optional display-names.json maps a different shortcut name to a registry name,
# for example { "work": "acct2" } if the desktop shortcut "Claude - work" opens registry profile "acct2".
$NameMap = [ordered]@{}
$reg = Read-Json $RegistryPath
if (-not $reg) { Die "profile registry not found or unreadable: $RegistryPath (create a profile first: claude-desktop-profile add <name>)" }
foreach ($rp in $reg.profiles.PSObject.Properties) { $NameMap[$rp.Name] = $rp.Name }
$dn = Read-Json (Join-Path $env:USERPROFILE '.claude-profiles\display-names.json')
if ($dn) { foreach ($m in $dn.PSObject.Properties) { foreach ($k in @($NameMap.Keys)) { if ($NameMap[$k] -eq $m.Value) { $NameMap.Remove($k) } }; $NameMap[$m.Name] = [string]$m.Value } }
$t = $Target.ToLower()
if ($t -ne 'all' -and -not $NameMap.Contains($t)) { Die "unknown target '$Target' (use $($NameMap.Keys -join ', ') or all)" }
$all = @(); foreach ($u in $NameMap.Keys) {
    $r = $reg.profiles.PSObject.Properties[$NameMap[$u]]
    if (-not $r -or -not [string]$r.Value.desktop_dir) { Die "profile '$($NameMap[$u])' is not registered with a desktop folder" }
    $all += [pscustomobject]@{ User = $u; Reg = $NameMap[$u]; Dir = ([string]$r.Value.desktop_dir).TrimEnd('\'); OwnExe = [string]$r.Value.desktop_exe }
}
$targets = if ($t -eq 'all') { $all } else { @($all | Where-Object User -eq $t) }
# profiles that run their own unpacked build are handled by claude-app-unpack
$own = @($targets | Where-Object { $_.OwnExe -and (Test-Path $_.OwnExe) })
foreach ($o in $own) {
    $h = @{}; if ($Check) { $h.Check = $true }; if ($Force) { $h.Force = $true }; if ($DryRun) { $h.DryRun = $true }
    & (Join-Path $PSScriptRoot 'claude-app-unpack.ps1') $o.Reg @h
}
$targets = @($targets | Where-Object { -not ($_.OwnExe -and (Test-Path $_.OwnExe)) })
if (-not $targets) { exit 0 }

function Get-Mains {
    $out = @()
    foreach ($p in (Get-CimInstance Win32_Process -Filter "Name='claude.exe'" -ErrorAction SilentlyContinue)) {
        $cl = [string]$p.CommandLine; $exe = [string]$p.ExecutablePath
        if (-not $cl -or $cl -match '--type=' -or ($exe -notlike "$AppBase\app-*\claude.exe" -and $exe -notmatch '\\App-[\d.]+\\app\\Claude\.exe$' -and $exe -notmatch '\\WindowsApps\\Claude_[^\\]+\\app\\Claude\.exe$' -and -not ($exe -eq '' -and $cl -match '--user-data-dir='))) { continue }
        $dir = $null; if ($cl -match '--user-data-dir=(?:"([^"]+)"|(\S+))') { $dir = ($(if ($Matches[1]) { $Matches[1] } else { $Matches[2] })).TrimEnd('\') }
        $out += [pscustomobject]@{ Pid = $p.ProcessId; Dir = $dir; Version = $(if ($exe -match '\\app-([\d.]+)\\') { $Matches[1] } elseif ($exe -match '\\App-([\d.]+)\\app\\') { $Matches[1] } elseif ($exe -match '\\Claude_([\d.]+)_') { $Matches[1] } else { '?' }) }
    }
    return $out
}
function Get-InstalledVersion {
    # classic per-user install first; else the Windows package (MSIX / Microsoft Store), which Windows updates itself
    $sq = Get-ChildItem $AppBase -Directory -Filter 'app-*' -ErrorAction SilentlyContinue | Where-Object { Test-Path (Join-Path $_.FullName 'claude.exe') } |
        ForEach-Object { try { [pscustomobject]@{ V = [version]($_.Name -replace '^app-', ''); N = ($_.Name -replace '^app-', ''); Kind = 'classic' } } catch { } } | Sort-Object V -Descending | Select-Object -First 1
    if ($sq) { return $sq }
    try {
        $pk = Get-AppxPackage -ErrorAction Stop | Where-Object { $_.PackageFamilyName -like 'Claude_*' } | Select-Object -First 1
        if ($pk) { return [pscustomobject]@{ V = [version]$pk.Version; N = [string]$pk.Version; Kind = 'packaged' } }
    } catch { }
    if ($env:CLAUDE_DESKTOP_EXE -and (Test-Path $env:CLAUDE_DESKTOP_EXE)) { try { $pv = (Get-Item $env:CLAUDE_DESKTOP_EXE).VersionInfo.ProductVersion; return [pscustomobject]@{ V = [version]$pv; N = $pv; Kind = 'override' } } catch { } }
    return $null
}function Show-State($latestV) {
    $inst = Get-InstalledVersion
    Say ("Latest published: {0}   Installed: {1}" -f $latestV, $(if ($inst) { $inst.N } else { 'none' }))
    $mains = @(Get-Mains)
    foreach ($p in $all) { $m = $mains | Where-Object { $_.Dir -ieq $p.Dir } | Select-Object -First 1; Say ("  {0,-12} ({1} folder): {2}" -f $p.User, $p.Reg, $(if ($m) { "running $($m.Version)" } else { 'not running' })) }
    foreach ($m in ($mains | Where-Object { -not $_.Dir })) { Say "  a Claude window WITHOUT a profile is running (pid $($m.Pid), version $($m.Version))" }
}
function Repair-Shortcuts {
    # Squirrel re-creates Start Menu "Claude.lnk" files that start the bare default profile; point them at your default profile instead (opt-in).
    $wsh = New-Object -ComObject WScript.Shell
    $defaultProfile = (Get-Content (Join-Path $env:USERPROFILE '.claude-profiles\current_profile') -Encoding UTF8 -ErrorAction SilentlyContinue | Select-Object -First 1)
    if (-not $defaultProfile -or -not ($NameMap.Values -contains $defaultProfile)) { $defaultProfile = @($NameMap.Values)[0] }
    $icon = (Get-ChildItem "$AppBase\app-*\claude.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName + ',0'
    $q = $Cc.Replace("'", "''")
    foreach ($lnk in @(Get-ChildItem (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs') -Recurse -Filter 'Claude.lnk' -ErrorAction SilentlyContinue)) {
        $l = $wsh.CreateShortcut($lnk.FullName)
        if ($l.TargetPath -notmatch 'claude\.exe$') { continue }
        $l.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
        $l.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -Command `"& '$q' desktop $defaultProfile; if (`$LASTEXITCODE -ne 0) { Write-Host 'Could not start Claude Desktop for $defaultProfile.'; pause }`""
        $l.WorkingDirectory = $env:USERPROFILE; $l.WindowStyle = 7; $l.IconLocation = $icon; $l.Save()
        Say "repointed shortcut $($lnk.FullName) to profile $defaultProfile"
    }
}

# what is the latest published version? (same feed and address rules the app uses; informational)
$latestV = $null
try {
    $latest = Invoke-RestMethod -Uri 'https://api.anthropic.com/api/desktop/win32/x64/setup/latest' -TimeoutSec 30
    if (([string]$latest.version) -match '^\d+\.\d+\.\d+$') { $latestV = [version]$latest.version } else { Say 'feed answer did not match the expected format; ignoring it' }
} catch { Say "could not reach the update feed: $($_.Exception.Message)" }
$inst = Get-InstalledVersion
$lv = if ($latestV) { $latestV } else { '(feed unreachable)' }
if (-not $inst) {
    Show-State $lv
    Say 'The shared Claude Desktop install was not found. Install it from https://claude.ai/download, then run this again. (A profile with its own build does not need it: claude-app-unpack <profile>.)'
    exit 1
}
$msixOnly = [bool]($latestV -and $latestV -gt $inst.V -and $inst.Kind -eq 'classic')   # a packaged install is updated by Windows, not by us
if ($Check) {
    Show-State $lv
    if ($msixOnly) { Say "A newer Desktop ($latestV) exists but only as an MSIX. The shared install stays as it is; to run one profile on it: claude-app-unpack <profile>" } elseif ($inst.Kind -eq 'packaged') { Say "Claude Desktop $($inst.N) is installed as a Windows package; Windows (Microsoft Store) updates it. This command restarts your profiles on it: claude-update all" } else { Say 'Installed version is current.' }
    exit 0
}

Show-State $lv
$mains = @(Get-Mains)
# profiles that must be (re)started: not running, or running a version older than the installed one, or forced
$work = @()
foreach ($p in $targets) {
    $m = $mains | Where-Object { $_.Dir -ieq $p.Dir } | Select-Object -First 1
    $older = $false; if ($m) { try { $older = ([version]$m.Version -lt $inst.V) } catch { } }
    if ($Force -or -not $m -or $older) { $work += $p }
}
if (-not $work) { if (-not $DryRun -and $RepointStartMenu) { Repair-Shortcuts }; Say 'Nothing to do: the selected profile(s) are running the newest installed version. (Use -Force to restart anyway.)'; exit 0 }
Say ("Plan: restart {0} on {1}" -f (($work | ForEach-Object User) -join ', '), $inst.N)
if ($DryRun) { Say 'DRYRUN: nothing changed.'; exit 0 }

foreach ($p in $work) { foreach ($m in ($mains | Where-Object { $_.Dir -ieq $p.Dir })) { Say "closing $($p.User) (pid $($m.Pid))"; Stop-Tree $m.Pid } }
Start-Sleep -Seconds 3
foreach ($p in $work) { Say "starting $($p.User)"; Start-Process -FilePath $Cc -ArgumentList @('desktop', $p.Reg) -WindowStyle Hidden; Start-Sleep -Seconds 6 }

# optional extras (off by default)
if ($RepointStartMenu) { Repair-Shortcuts }
if ($ArchiveDefault) {
    $def = Join-Path $env:APPDATA 'Claude'
    if ((Test-Path $def) -and -not (@(Get-Mains | Where-Object { -not $_.Dir }).Count)) {
        $arch = Join-Path $env:APPDATA 'Claude.default-archive'
        if (-not (Test-Path $arch)) { Move-Item $def $arch; Say "moved the default profile data to $arch (nothing deleted)" }
        else { $arch2 = $arch + '-' + (Get-Date -Format yyyyMMdd-HHmmss); Move-Item $def $arch2; Say "moved the default profile data to $arch2 (nothing deleted)" }
    }
}
Say 'Done.'; Show-State $lv
