# claude-uri-router.ps1
# Routes claude:// links (Google/SSO/magic-link sign-in callbacks, deep links) to the correct Claude
# Desktop PROFILE instead of the default, profile-less install.
#
# Why: Windows has ONE handler per URL scheme and Claude Desktop re-registers itself at every launch
# with a bare "claude.exe %1" (no --user-data-dir), so callbacks always opened the default profile.
# This router is registered instead (the key is locked against rewrites; see install-claude-uri-router.ps1).
#
# Selection:
#   1. no registered profiles                        -> default app (nothing better is known)
#   2. exactly one profile window running            -> that one
#   3. several running, exactly one is signed out    -> that one (it is the one waiting for the callback)
#   4. otherwise                                     -> picker (last choice preselected)
#   5. none running                                  -> picker over all profiles, then start it via cc.cmd
#
# Safety: URL is validated; only scheme/host/path are logged (queries carry one-time sign-in codes);
# one router instance at a time; the picker auto-closes after 5 minutes.

param(
    [Parameter(Position = 0)][string]$Url,
    [switch]$DryRun,
    [string]$ForceProfile,
    [string]$ExtraDir,          # test hook: treat this extra user-data-dir as a registered profile
    [switch]$SelfTest
)

$ErrorActionPreference = 'Stop'
$StateDir = Join-Path $env:LOCALAPPDATA 'claude-uri-router'
$RegistryPath = Join-Path $env:USERPROFILE '.claude-profiles\registry.json'
$Launcher = (Get-Content (Join-Path $env:USERPROFILE '.claude-profiles\launcher.txt') -Encoding UTF8 -ErrorAction SilentlyContinue | Select-Object -First 1); if (-not $Launcher -or -not (Test-Path $Launcher)) { $Launcher = Join-Path $env:USERPROFILE '.local\bin\cc.cmd' }   # installer writes launcher.txt; otherwise Cortex cc.cmd
$CcCmd = $Launcher
$PickerTimeoutSeconds = 300
New-Item -ItemType Directory -Force $StateDir | Out-Null

function Write-RouterLog([string]$Message) {
    try {
        $f = Join-Path $StateDir 'router.log'
        if ((Test-Path $f) -and (Get-Item $f).Length -gt 262144) { Set-Content -Path $f -Encoding UTF8 -Value (Get-Content $f -Tail 300 -Encoding UTF8) }
        Add-Content -Path $f -Encoding UTF8 -Value ("{0:s} {1}" -f (Get-Date), $Message)
    } catch { }
}

function Test-ClaudeUrl([string]$Candidate) {
    # No whitespace, quotes, backticks, angle brackets, carets, pipes or backslashes.
    return [bool]($Candidate -cmatch '^claude:[^\s"`<>^|\\]+\z')
}

function Get-SafeUrlForLog([string]$Candidate) {
    return ($Candidate -replace '[?#].*$', '') + ' (query hidden)'
}

function Get-ClaudeExe {
    $base = Join-Path $env:LOCALAPPDATA 'AnthropicClaude'
    $apps = Get-ChildItem $base -Directory -Filter 'app-*' -ErrorAction SilentlyContinue |
        Where-Object { Test-Path (Join-Path $_.FullName 'claude.exe') } |
        Sort-Object { try { [version]($_.Name -replace '^app-', '') } catch { [version]'0.0' } } -Descending
    if ($apps) { return (Join-Path @($apps)[0].FullName 'claude.exe') }
    $stub = Join-Path $base 'claude.exe'
    if (Test-Path $stub) { return $stub }
    $alias = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\claude-desktop.exe'   # Windows package (MSIX / Microsoft Store)
    if (Test-Path $alias) { return $alias }
    throw 'Claude Desktop executable not found (classic install under %LOCALAPPDATA%\AnthropicClaude, or the Windows package alias claude-desktop.exe)'
}

function Get-ProfileExe([string]$Dir) {
    # A profile may run its own Desktop build (registry key desktop_exe); otherwise the shared install.
    try {
        $reg = Get-Content $RegistryPath -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($p in $reg.profiles.PSObject.Properties) {
            if (([string]$p.Value.desktop_dir).TrimEnd('\') -eq $Dir.TrimEnd('\')) {
                $e = [string]$p.Value.desktop_exe
                if ($e -and (Test-Path $e)) { return $e }
            }
        }
    } catch { }
    return (Get-ClaudeExe)
}

function Get-ProfileEmail([string]$Dir) {
    foreach ($f in (Get-ChildItem $Dir -Filter 'PROFILE_INFO*.txt' -ErrorAction SilentlyContinue)) {
        $m = Select-String -Path $f.FullName -Pattern 'Account email\s*:\s*(\S+)' | Select-Object -First 1
        if ($m) { return $m.Matches[0].Groups[1].Value }
    }
    return ''
}

function Get-ShortcutLabels {
    # Folder-profile name -> the name on the desktop shortcut that opens it (shortcut "Claude - <Name>" -> label "<Name>").
    # Folder names and shortcut names are deliberately crossed on this machine, so show the shortcut name.
    $map = @{}
    try {
        $sh = New-Object -ComObject WScript.Shell
        foreach ($f in (Get-ChildItem ([Environment]::GetFolderPath('Desktop')) -Filter 'Claude - *.lnk' -ErrorAction SilentlyContinue)) {
            $a = $sh.CreateShortcut($f.FullName).Arguments
            if ($a -match 'desktop ([A-Za-z0-9_-]+)[;'']') { $map[$Matches[1]] = ($f.BaseName -replace '^Claude - ', '') }
        }
    } catch { }
    return $map
}

function Get-ClaudeProfiles {
    $out = @()
    $labels = Get-ShortcutLabels
    if (Test-Path $RegistryPath) {
        $reg = Get-Content $RegistryPath -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($p in $reg.profiles.PSObject.Properties) {
            $dir = [string]$p.Value.desktop_dir
            if ($dir -and (Test-Path $dir)) {
                $label = if ($labels.ContainsKey($p.Name)) { $labels[$p.Name] } else { $p.Name }
                $out += [pscustomobject]@{ Name = $p.Name; Label = $label; Dir = $dir.TrimEnd('\'); Email = (Get-ProfileEmail $dir) }
            }
        }
    }
    if ($ExtraDir) { $out += [pscustomobject]@{ Name = 'test'; Label = 'test'; Dir = $ExtraDir.TrimEnd('\'); Email = '' } }
    return $out
}

function Get-RunningProfileDirs {
    $dirs = @()
    foreach ($p in (Get-CimInstance Win32_Process -Filter "Name='claude.exe'" -ErrorAction SilentlyContinue)) {
        $cl = [string]$p.CommandLine
        if ($cl -and $cl -notmatch '--type=' -and $cl -match '--user-data-dir=(?:"([^"]+)"|(\S+))') {
            $d = if ($Matches[1]) { $Matches[1] } else { $Matches[2] }
            $dirs += $d.TrimEnd('\')
        }
    }
    return $dirs
}

function Get-LoginState([string]$Dir) {
    # 'out' | 'in' | 'unknown', from the most recent login-state line in the profile's main.log.
    $log = Join-Path $Dir 'logs\main.log'
    if (-not (Test-Path $log)) { return 'unknown' }
    try {
        $fs = [IO.File]::Open($log, 'Open', 'Read', 'ReadWrite')
        try {
            $n = [int][Math]::Min($fs.Length, 800KB)
            [void]$fs.Seek(-$n, 'End')
            $buf = New-Object byte[] $n
            [void]$fs.Read($buf, 0, $n)
        } finally { $fs.Dispose() }
    } catch { return 'unknown' }
    $text = [Text.Encoding]::UTF8.GetString($buf)
    $hits = [regex]::Matches($text, 'User is logged out, skipping account ID wait|Login-state transition \(loggedOut: \w+ \S+ (true|false)')
    if ($hits.Count -eq 0) { return 'unknown' }
    $last = $hits[$hits.Count - 1]
    if ($last.Value -like 'User is logged out*') { return 'out' }
    if ($last.Groups[1].Value -eq 'true') { return 'out' } else { return 'in' }
}

function Select-Target($Profiles, $RunningDirs, $States) {
    $running = @($Profiles | Where-Object { $RunningDirs -contains $_.Dir })
    if ($running.Count -eq 1) { return [pscustomobject]@{ Profile = $running[0]; Reason = 'only-running'; Candidates = $running } }
    if ($running.Count -gt 1) {
        $out = @($running | Where-Object { $States[$_.Name] -eq 'out' })
        if ($out.Count -eq 1) { return [pscustomobject]@{ Profile = $out[0]; Reason = 'only-signed-out'; Candidates = $running } }
        return [pscustomobject]@{ Profile = $null; Reason = 'ambiguous'; Candidates = $running }
    }
    return [pscustomobject]@{ Profile = $null; Reason = 'none-running'; Candidates = @($Profiles) }
}

function Show-ProfilePicker($Candidates, [string]$DefaultName) {
    # Runs the chooser as a separate process with no inherited hide flag: a window shown by this
    # hidden-launched process would stay invisible.
    $picker = Join-Path $PSScriptRoot 'claude-uri-picker.ps1'
    $arg = (@($Candidates) | ForEach-Object {
            $lab = if ($_.Label) { $_.Label } else { $_.Name }
            $disp = if ($_.Email) { "$lab   -   $($_.Email)" } else { $lab }
            "$($_.Name)|$disp"
        }) -join ';'
    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = 'powershell.exe'
    $psi.Arguments = "-NoProfile -ExecutionPolicy Bypass -STA -File `"$picker`" -Candidates `"$arg`" -Default `"$DefaultName`" -TimeoutSeconds $PickerTimeoutSeconds"
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $p = [Diagnostics.Process]::Start($psi)
    $readTask = $p.StandardOutput.ReadToEndAsync()
    if (-not $p.WaitForExit(($PickerTimeoutSeconds + 30) * 1000)) { try { $p.Kill() } catch { } ; return $null }
    $name = $readTask.Result.Trim()
    return (@($Candidates) | Where-Object { $_.Name -eq $name } | Select-Object -First 1)
}

function Send-UrlToDefaultApp([string]$Target) {
    Start-Process -FilePath (Get-ClaudeExe) -ArgumentList @("`"$Target`"")
}

function Send-UrlToProfile($Profile, [string]$Target) {
    $exe = Get-ProfileExe $Profile.Dir
    if ((Get-RunningProfileDirs) -notcontains $Profile.Dir) {
        # Cold start through the user's own launcher so config env etc. match the desktop shortcut.
        Write-RouterLog "profile $($Profile.Name) not running; starting via cc.cmd"
        Start-Process -FilePath $CcCmd -ArgumentList @('desktop', $Profile.Name) -WindowStyle Hidden
        for ($i = 0; $i -lt 60 -and ((Get-RunningProfileDirs) -notcontains $Profile.Dir); $i++) { Start-Sleep -Milliseconds 500 }
        Start-Sleep -Seconds 5
    }
    # Same user-data-dir => Electron's single-instance lock hands the URL to the running window.
    Start-Process -FilePath $exe -ArgumentList @("--user-data-dir=`"$($Profile.Dir.TrimEnd('\'))`"", "`"$Target`"")
}

if ($SelfTest) {
    $script:fail = 0
    function Assert($ok, $what) { if ($ok) { "PASS  $what" } else { "FAIL  $what"; $script:fail++ } }
    $P = @([pscustomobject]@{Name='a';Dir='C:\x\a';Email=''}, [pscustomobject]@{Name='b';Dir='C:\x\b';Email=''}, [pscustomobject]@{Name='c';Dir='C:\x\c';Email=''})
    $r = Select-Target $P @('C:\X\A') @{}
    Assert ($r.Profile.Name -eq 'a' -and $r.Reason -eq 'only-running') 'one running -> that profile (case-insensitive path)'
    $r = Select-Target $P @('C:\x\a','C:\x\b') @{a='in';b='out'}
    Assert ($r.Profile.Name -eq 'b' -and $r.Reason -eq 'only-signed-out') 'two running, one signed out -> the signed-out one'
    $r = Select-Target $P @('C:\x\a','C:\x\b') @{a='in';b='in'}
    Assert ($null -eq $r.Profile -and $r.Reason -eq 'ambiguous' -and $r.Candidates.Count -eq 2) 'two running, none signed out -> picker over running only'
    $r = Select-Target $P @('C:\x\a','C:\x\b') @{a='unknown';b='unknown'}
    Assert ($null -eq $r.Profile -and $r.Reason -eq 'ambiguous') 'two running, states unknown -> picker (never guess)'
    $r = Select-Target $P @('C:\x\a','C:\x\b','C:\x\c') @{a='out';b='out';c='in'}
    Assert ($null -eq $r.Profile -and $r.Reason -eq 'ambiguous') 'two signed out -> picker'
    $r = Select-Target $P @() @{}
    Assert ($null -eq $r.Profile -and $r.Reason -eq 'none-running' -and $r.Candidates.Count -eq 3) 'none running -> picker over all'
    $r = Select-Target @() @() @{}
    Assert ($null -eq $r.Profile -and @($r.Candidates).Count -eq 0) 'no profiles at all -> no candidates (caller falls back to default app)'
    Assert (Test-ClaudeUrl 'claude://claude.ai/magic-link#abc:def') 'valid magic-link URL accepted'
    Assert (Test-ClaudeUrl 'claude://login/callback?code=a%20b&state=x') 'valid callback URL with query accepted'
    Assert (Test-ClaudeUrl 'claude://x?a=1&b=2&c=%7Bjson%7D') 'ampersand and percent-encoding accepted'
    Assert (-not (Test-ClaudeUrl 'claude://x" -Command calc')) 'quote/space injection rejected'
    Assert (-not (Test-ClaudeUrl 'https://evil.example/')) 'non-claude scheme rejected'
    Assert (-not (Test-ClaudeUrl 'claude://x`whoami')) 'backtick rejected'
    Assert (-not (Test-ClaudeUrl 'claude://x|calc')) 'pipe rejected'
    Assert (-not (Test-ClaudeUrl 'claude://x^y')) 'caret rejected'
    Assert (-not (Test-ClaudeUrl '')) 'empty rejected'
    Assert ((Get-SafeUrlForLog 'claude://login/cb?code=SECRET#frag') -notmatch 'SECRET') 'log helper hides query'
    Assert ((Get-SafeUrlForLog 'claude://login/cb#SECRETFRAG') -notmatch 'SECRET') 'log helper hides fragment'
    if ($script:fail -eq 0) { 'ALL PASSED' } else { "$($script:fail) FAILED"; exit 1 }
    exit 0
}

# ---- normal operation (one router at a time) ----
$sid0 = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value   # per-user name: another Windows account must not block this one
$mutex = New-Object Threading.Mutex($false, ('Global\claude-uri-router-' + $sid0))
$haveLock = $false
try {
    try { $haveLock = $mutex.WaitOne(120000) } catch [Threading.AbandonedMutexException] { $haveLock = $true }
    if (-not $haveLock) { Write-RouterLog 'another router instance held the lock too long; link dropped'; exit 3 }

    if (-not $Url -or -not (Test-ClaudeUrl $Url)) { Write-RouterLog 'rejected: missing or malformed URL'; exit 2 }
    $profiles = @(Get-ClaudeProfiles)
    if ($profiles.Count -eq 0) {
        Write-RouterLog ("{0} -> default app (no registered profiles)" -f (Get-SafeUrlForLog $Url))
        if ($DryRun) { 'DRYRUN: no registered profiles; would send to default app'; exit 0 }
        Send-UrlToDefaultApp $Url
        exit 0
    }
    $running = @(Get-RunningProfileDirs)
    $states = @{}
    foreach ($p in $profiles) { if ($running -contains $p.Dir) { $states[$p.Name] = Get-LoginState $p.Dir } }

    if ($ForceProfile) {
        $pick = $profiles | Where-Object Name -eq $ForceProfile | Select-Object -First 1
        $decision = [pscustomobject]@{ Profile = $pick; Reason = 'forced'; Candidates = @($profiles) }
    } else {
        $decision = Select-Target $profiles $running $states
    }

    if (-not $decision.Profile) {
        $lastFile = Join-Path $StateDir 'last.txt'
        $last = if (Test-Path $lastFile) { (Get-Content $lastFile -Raw -Encoding UTF8).Trim() } else { '' }
        if ($DryRun) { "DRYRUN: would show picker over: $(@($decision.Candidates).Name -join ', ') ($($decision.Reason))"; exit 0 }
        $decision.Profile = Show-ProfilePicker $decision.Candidates $last
        if (-not $decision.Profile) { Write-RouterLog 'picker cancelled or timed out; link dropped'; exit 0 }
    }

    $stateText = ($states.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ','
    Write-RouterLog ("{0} -> {1} [{2}] states: {3}" -f (Get-SafeUrlForLog $Url), $decision.Profile.Name, $decision.Reason, $stateText)
    if ($DryRun) { "DRYRUN: would send to profile '$($decision.Profile.Name)' ($($decision.Reason)); states: $stateText"; exit 0 }
    Set-Content -Path (Join-Path $StateDir 'last.txt') -Encoding UTF8 -Value $decision.Profile.Name
    Send-UrlToProfile $decision.Profile $Url
} catch {
    Write-RouterLog ("ERROR: " + $_.Exception.Message)
    exit 1
} finally {
    if ($haveLock) { try { $mutex.ReleaseMutex() } catch { } }
    $mutex.Dispose()
}
