# claude-profile-keeper.ps1
# Keeps your Claude Desktop profiles alive across in-app updates.
#
# Problem: after an update, Squirrel relaunches claude.exe WITHOUT --user-data-dir. That opens the
# default (profile-less, signed-out) app and your real profiles stay closed.
#
# This keeper polls every 15 s and:
#   1. remembers which registered profiles are running (keeper-state.json)
#   2. if a profile-less Claude Desktop main process appears AND a newer app-<version> folder was
#      installed within the last MaxAppAgeMinutes (the update window), it
#        - closes that blank default instance (process tree), and
#        - restarts every remembered profile that is no longer running, via cc.cmd (same as the shortcuts).
# Outside the update window it never touches anything, so intentional launches are safe.
#
# Modes: default = loop forever. -Once = a single pass. -DryRun = log what it would do, change nothing.
# -SelfTest = offline logic tests.

param(
    [switch]$Once,
    [switch]$DryRun,
    [switch]$SelfTest,
    [int]$RecentMinutes = 4,
    [int]$PollSeconds = 15
)

$ErrorActionPreference = 'Stop'
$StateDir = Join-Path $env:LOCALAPPDATA 'claude-uri-router'
$StateFile = Join-Path $StateDir 'keeper-state.json'
$LogFile = Join-Path $StateDir 'keeper.log'
$RegistryPath = Join-Path $env:USERPROFILE '.claude-profiles\registry.json'
$Launcher = (Get-Content (Join-Path $env:USERPROFILE '.claude-profiles\launcher.txt') -Encoding UTF8 -ErrorAction SilentlyContinue | Select-Object -First 1); if (-not $Launcher -or -not (Test-Path $Launcher)) { $Launcher = Join-Path $env:USERPROFILE '.local\bin\cc.cmd' }   # installer writes launcher.txt; otherwise Cortex cc.cmd
$CcCmd = $Launcher
$AppBase = Join-Path $env:LOCALAPPDATA 'AnthropicClaude'
New-Item -ItemType Directory -Force $StateDir | Out-Null

function Write-KeeperLog([string]$m) {
    try {
        if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 262144) { Set-Content -Path $LogFile -Encoding UTF8 -Value (Get-Content $LogFile -Tail 300 -Encoding UTF8) }
        Add-Content $LogFile -Encoding UTF8 ("{0:s} {1}" -f (Get-Date), $m)
    } catch { }
}
$script:ActionTimes = New-Object System.Collections.Generic.List[datetime]

function Get-DesktopMains {
    # Desktop app main processes only (not renderer/gpu helpers, not Claude Code CLI children).
    $out = @()
    foreach ($p in (Get-CimInstance Win32_Process -Filter "Name='claude.exe'" -ErrorAction SilentlyContinue)) {
        $cl = [string]$p.CommandLine
        $exe = [string]$p.ExecutablePath
        if (-not $cl -or $cl -match '--type=' -or ($exe -notlike "$AppBase\app-*\claude.exe" -and $exe -notmatch '\\App-[\d.]+\\app\\Claude\.exe$' -and $exe -notmatch '\\WindowsApps\\Claude_[^\\]+\\app\\Claude\.exe$' -and -not ($exe -eq '' -and $cl -match '--user-data-dir='))) { continue }   # shared install, or a profile's own unpacked build
        $dir = $null
        if ($cl -match '--user-data-dir=(?:"([^"]+)"|(\S+))') { $dir = if ($Matches[1]) { $Matches[1] } else { $Matches[2] }; $dir = $dir.TrimEnd('\') }
        $out += [pscustomobject]@{ Pid = $p.ProcessId; Dir = $dir; Created = [datetime]$p.CreationDate }
    }
    return $out
}

function Get-RegisteredProfiles {
    $out = @()
    if (Test-Path $RegistryPath) {
        $reg = Get-Content $RegistryPath -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($p in $reg.profiles.PSObject.Properties) {
            $d = [string]$p.Value.desktop_dir
            if ($d) { $out += [pscustomobject]@{ Name = $p.Name; Dir = $d.TrimEnd('\') } }
        }
    }
    return $out
}

function Get-NewestAppAgeMinutes {
    $d = Get-ChildItem $AppBase -Directory -Filter 'app-*' -ErrorAction SilentlyContinue | Sort-Object CreationTime -Descending | Select-Object -First 1
    if (-not $d) { return [double]::MaxValue }
    return ((Get-Date) - $d.CreationTime).TotalMinutes
}

# Pure decision function (unit-tested): what should the keeper do on this pass?
# $Seen: hashtable profile-dir -> last time that profile was seen running.
# A blank (no --user-data-dir) Desktop main that STARTS within $WindowMin minutes after a profile vanished (not before it was last
# seen, give or take a minute) is the post-update relaunch Squirrel does without arguments: close it, reopen the vanished profiles.
# A blank window opened on purpose later (or while nothing vanished) is left alone.
function Get-KeeperAction($Mains, $Seen, $Now, $WindowMin) {
    $withDir = @($Mains | Where-Object { $_.Dir })
    $argless = @($Mains | Where-Object { -not $_.Dir })
    $runningDirs = @($withDir.Dir)
    $action = [pscustomobject]@{ KillPids = @(); Relaunch = @(); SeenNow = $runningDirs }
    $missing = @($Seen.Keys | Where-Object { $runningDirs -notcontains $_ })
    $relaunch = New-Object System.Collections.Generic.List[string]
    foreach ($b in $argless) {
        $hit = $false
        foreach ($d in $missing) {
            $gap = ([datetime]$b.Created - [datetime]$Seen[$d]).TotalMinutes
            if ($gap -ge -1 -and $gap -le $WindowMin) { $hit = $true; if (-not $relaunch.Contains($d)) { $relaunch.Add($d) } }
        }
        if ($hit) { $action.KillPids += $b.Pid }
    }
    $action.Relaunch = @($relaunch)
    return $action
}

if ($SelfTest) {
    $script:bad = 0
    function Assert($ok, $w) { if ($ok) { "PASS  $w" } else { "FAIL  $w"; $script:bad++ } }
    $now = Get-Date
    $a = [pscustomobject]@{ Pid = 1; Dir = 'C:\p\one'; Created = $now.AddHours(-3) }
    function Blank($pid0, $created) { [pscustomobject]@{ Pid = $pid0; Dir = $null; Created = $created } }
    $seen2 = @{ 'C:\p\one' = $now.AddSeconds(-40); 'C:\p\two' = $now.AddSeconds(-45) }
    $r = Get-KeeperAction @($a) @{} $now 4
    Assert (@($r.KillPids).Count -eq 0 -and @($r.Relaunch).Count -eq 0) 'normal run, nothing to do'
    $r = Get-KeeperAction @((Blank 9 $now.AddSeconds(-15))) $seen2 $now 4
    Assert (@($r.KillPids) -contains 9 -and @($r.Relaunch).Count -eq 2) 'blank app 30 s after both profiles vanished: close it, reopen both'
    $r = Get-KeeperAction @((Blank 9 $now.AddSeconds(-15)), $a) $seen2 $now 4
    Assert (@($r.KillPids) -contains 9 -and @($r.Relaunch).Count -eq 1 -and $r.Relaunch[0] -eq 'C:\p\two') 'one profile still running: reopen only the vanished one'
    $r = Get-KeeperAction @((Blank 9 $now)) @{ 'C:\p\one' = $now.AddMinutes(-10) } $now 4
    Assert (@($r.KillPids).Count -eq 0) 'blank app opened 10 minutes after the profile closed (on purpose): left alone'
    $r = Get-KeeperAction @((Blank 9 $now.AddMinutes(-30))) @{ 'C:\p\one' = $now.AddMinutes(-5) } $now 4
    Assert (@($r.KillPids).Count -eq 0) 'blank app that started BEFORE the profile was last seen: left alone'
    $r = Get-KeeperAction @((Blank 9 $now)) @{} $now 4
    Assert (@($r.KillPids).Count -eq 0) 'blank app, nothing remembered: left alone'
    $r = Get-KeeperAction @((Blank 9 $now), $a) @{ 'C:\p\one' = $now.AddSeconds(-1) } $now 4
    Assert (@($r.KillPids).Count -eq 0) 'blank app next to all running profiles: left alone'
    $r = Get-KeeperAction @() $seen2 $now 4
    Assert (@($r.KillPids).Count -eq 0) 'nothing running: no action (user may have closed everything)'
    $r = Get-KeeperAction @((Blank 9 $now.AddSeconds(-20)), (Blank 10 $now.AddMinutes(-20))) $seen2 $now 4
    Assert (@($r.KillPids).Count -eq 1 -and $r.KillPids[0] -eq 9) 'two blank windows: only the one that appeared right after the restart is closed'
    if ($script:bad -eq 0) { 'ALL PASSED' } else { "$($script:bad) FAILED"; exit 1 }
    exit 0
}

function Read-Seen {
    $h = @{}
    if (Test-Path $StateFile) {
        try {
            $j = Get-Content $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($j.seen) { foreach ($p in $j.seen.PSObject.Properties) { $h[$p.Name] = [datetime]$p.Value } }
        } catch { }
    }
    return $h
}

function Stop-Tree([int]$ProcId) {
    # taskkill writes to stderr when a PID is already gone; under $ErrorActionPreference='Stop' that would abort the script.
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try { & taskkill.exe /PID $ProcId /T /F *> $null } catch { } finally { $ErrorActionPreference = $old }
}

$script:Seen = Read-Seen          # in memory: refreshed on every pass, saved to disk at most once a minute
$script:SavedAt = Get-Date '2000-01-01'

# Cheap change detector. The full process query (WMI, needed for command lines) costs ~180 ms and wakes the WMI host; listing process ids costs ~6 ms.
# So each pass lists ids + start times, and only when that set differs from the last pass is the WMI query run again. With no Claude open, or nothing
# starting or stopping, the keeper does no WMI work at all. Returns $null when the list cannot be read, which forces a full query (never a stale answer).
function Get-ClaudeSignature {
    try {
        $ps = [Diagnostics.Process]::GetProcessesByName('claude')
        try { return (@($ps | ForEach-Object { $t = ''; try { $t = $_.StartTime.Ticks } catch { }; '{0}:{1}' -f $_.Id, $t } | Sort-Object) -join ',') }
        finally { foreach ($x in $ps) { $x.Dispose() } }
    } catch { return $null }
}
$script:Sig = $null
$script:CachedMains = @()

function Invoke-Pass {
    $now = Get-Date
    $sig = Get-ClaudeSignature
    if ($null -eq $sig -or $null -eq $script:Sig -or $sig -ne $script:Sig) { $script:CachedMains = @(Get-DesktopMains); $script:Sig = $sig }
    $mains = $script:CachedMains
    $act = Get-KeeperAction $mains $script:Seen $now $RecentMinutes
    foreach ($dir in @($act.SeenNow)) { $script:Seen[$dir] = $now }
    foreach ($k in @($script:Seen.Keys)) { if (($now - $script:Seen[$k]).TotalDays -gt 14) { $script:Seen.Remove($k) } }
    if (($now - $script:SavedAt).TotalSeconds -gt 60 -and @($act.SeenNow).Count -gt 0) {
        $o = [ordered]@{}; foreach ($k in $script:Seen.Keys) { $o[$k] = $script:Seen[$k].ToString('s') }
        try { [IO.File]::WriteAllText($StateFile, ([pscustomobject]@{ seen = [pscustomobject]$o; updated = $now.ToString('s') } | ConvertTo-Json), (New-Object Text.UTF8Encoding($false))); $script:SavedAt = $now } catch { }
    }
    if (@($act.KillPids).Count -eq 0) { return }
    # Cooldown: never act more than 3 times in 10 minutes (protects against a respawn loop).
    $cut = $now.AddMinutes(-10)
    [void]$script:ActionTimes.RemoveAll([Predicate[datetime]]{ param($t) $t -lt $cut })
    if ($script:ActionTimes.Count -ge 3) { Write-KeeperLog 'cooldown: already acted 3 times in 10 minutes; skipping this pass'; return }
    if (-not (Test-Path $CcCmd)) { Write-KeeperLog "cannot act: $CcCmd not found"; return }
    $script:ActionTimes.Add($now)
    $profiles = Get-RegisteredProfiles
    Write-KeeperLog ("blank default-profile Claude app detected right after a restart (pids {0}); relaunch needed: {1}" -f ($act.KillPids -join ','), (($act.Relaunch | ForEach-Object { Split-Path $_ -Leaf }) -join ','))
    if ($DryRun) { Write-KeeperLog 'DRYRUN: no changes made'; return }
    foreach ($procId in $act.KillPids) { Stop-Tree $procId }
    Start-Sleep -Seconds 3
    foreach ($dir in $act.Relaunch) {
        $name = ($profiles | Where-Object { $_.Dir.TrimEnd('\') -eq $dir.TrimEnd('\') } | Select-Object -First 1).Name
        if ($name) { Write-KeeperLog "relaunching profile $name"; Start-Process -FilePath $CcCmd -ArgumentList @('desktop', $name) -WindowStyle Hidden; Start-Sleep -Seconds 4 }
    }
}

# Optional (marker file written by the installer): keep the plain "Claude" entry out of the Start Menu / Windows search, so search shows only the named
# profiles. Claude Desktop recreates that entry on every launch or update; it opens the DEFAULT profile, which is rarely the one you mean.
# The shortcut is moved (never deleted) to ~\.local\claude-kit\hidden-shortcuts, so putting it back is a file move.
function Hide-DefaultClaudeShortcut {
    $marker = Join-Path $env:USERPROFILE '.local\claude-kit\hide-default-claude-shortcut'
    if (-not (Test-Path $marker)) { return }
    $programs = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
    $lnk = Join-Path $programs 'Claude.lnk'
    if (-not (Test-Path -LiteralPath $lnk)) { return }
    $sh = New-Object -ComObject WScript.Shell
    $l = $sh.CreateShortcut($lnk)
    if ($l.TargetPath -notmatch 'claude\.exe$' -or $l.Arguments) { return }   # only the plain launcher; never a shortcut that names a profile
    $dest = Join-Path $env:USERPROFILE '.local\claude-kit\hidden-shortcuts'
    New-Item -ItemType Directory -Force $dest | Out-Null
    Move-Item -LiteralPath $lnk -Destination (Join-Path $dest ('Claude-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.lnk')) -Force
    Write-KeeperLog 'moved the plain Claude Start Menu entry to hidden-shortcuts (it opens the default profile)'
}

$keeperMutex = $null
if (-not $Once) {
    # Only one looping keeper per user, whatever launched it.
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value   # per-user name: another Windows account must not block (or crash) this one
    $got = $false
    try { $keeperMutex = New-Object Threading.Mutex($false, ('Global\claude-profile-keeper-' + $sid)); $got = $keeperMutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $got = $true } catch { Write-KeeperLog "mutex error: $($_.Exception.Message)"; exit 0 }
    if (-not $got) { Write-KeeperLog 'another keeper instance is already running; exiting'; exit 0 }
}
Write-KeeperLog "keeper started (once=$Once dryrun=$DryRun recent=${RecentMinutes}m)"
# A PowerShell host idles at 70-110 MB resident. Before each sleep, collect garbage and hand the unused pages back to Windows; they fault in again on
# the next pass (a few ms), and the resident size settles near 15-30 MB. Failure to trim is harmless and ignored.
function Compress-KeeperMemory {
    try { [GC]::Collect(); [GC]::WaitForPendingFinalizers(); $me = [Diagnostics.Process]::GetCurrentProcess(); $me.MaxWorkingSet = $me.MaxWorkingSet; $me.Dispose() } catch { }
}
do {
    try { Invoke-Pass } catch { Write-KeeperLog ("ERROR: " + $_.Exception.Message) }
    try { Hide-DefaultClaudeShortcut } catch { Write-KeeperLog ("ERROR (start menu entry): " + $_.Exception.Message) }
    if (-not $Once) { Compress-KeeperMemory; Start-Sleep -Seconds $PollSeconds }
} while (-not $Once)

