# claude-app-unpack.ps1 - run a profile on its OWN, newer Claude Desktop build (unpacked from Anthropic's signed MSIX), so the
# profile does not depend on the shared Squirrel install (no auto-update restarts, no claude:// handler takeover, no admin).
#   claude-app-unpack <profile> [-Check] [-Force] [-DryRun] [-NoRestart] [-Auto]
#   -NoRestart  prepare and register the new build but never touch the running window (it uses the new build the next time it starts)
#   -Auto       the quiet background update the launcher starts: checks, stages the build, registers it, and restarts the profile on it only once it has been idle
# <profile> is the registry name (see: claude-desktop-profile list). The profile's registry entry gets  desktop_exe  = the unpacked Claude.exe;
# `claude-desktop-profile desktop <profile>` and the claude:// router both launch that exe for that profile only. Other profiles are untouched.
# Safety: the address pattern is checked, the package signature must be Valid and issued to Anthropic or it is deleted unrun, the build is
# unpacked into a temporary folder and only moved into place when complete, the previous build stays on disk for rollback
# (set desktop_exe back), and only builds named App-<version> older than the last two (and not used by any profile) are removed.
param([Parameter(Mandatory = $true, Position = 0)][string]$Profile, [switch]$Check, [switch]$Force, [switch]$DryRun, [switch]$NoRestart, [switch]$Auto)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'claude-kit-common.ps1')
$ProgressPreference = 'SilentlyContinue'   # Windows PowerShell 5.1's progress bar makes downloads crawl in a hidden/non-interactive window
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Utf8 = New-Object Text.UTF8Encoding($false)
$RegistryPath = if ($env:CLAUDE_PROFILES_REGISTRY) { $env:CLAUDE_PROFILES_REGISTRY } else { Join-Path $env:USERPROFILE '.claude-profiles\registry.json' }
$Launcher = (Get-Content (Join-Path $env:USERPROFILE '.claude-profiles\launcher.txt') -Encoding UTF8 -ErrorAction SilentlyContinue | Select-Object -First 1); if (-not $Launcher -or -not (Test-Path $Launcher)) { $Launcher = Join-Path $env:USERPROFILE '.local\bin\cc.cmd' }   # installer writes launcher.txt; otherwise Cortex cc.cmd
$Cc = $Launcher
$LogDir = Join-Path $env:LOCALAPPDATA 'claude-uri-router'; New-Item -ItemType Directory -Force $LogDir | Out-Null
function Say($m) { Write-Host $m; try { Add-Content (Join-Path $LogDir 'update.log') -Encoding UTF8 ("{0:s} [unpack] {1}" -f (Get-Date), $m) } catch { } }
function Die($m) { Say "ERROR: $m"; if ($Auto) { exit 0 }; exit 1 }   # a background check that finds no network just ends quietly
function Save-Registry($r) {
    # write to a temp file next to the registry, keep one backup, then swap: a crash or a locked file can never leave a truncated registry
    $tmp = $RegistryPath + '.tmp'
    [IO.File]::WriteAllText($tmp, ($r | ConvertTo-Json -Depth 6), $Utf8)
    if (Test-Path $RegistryPath) { [IO.File]::Replace($tmp, $RegistryPath, ($RegistryPath + '.bak-unpack')) } else { Move-Item $tmp $RegistryPath -Force }
}
function Test-Build([string]$d) { (Test-Path (Join-Path $d 'app\Claude.exe')) -and (Test-Path (Join-Path $d 'app\resources\app.asar.unpacked\node_modules\@ant\claude-native\claude-native-binding.node')) }

if (-not (Test-Path $RegistryPath)) { Die "profile registry not found: $RegistryPath" }
$reg = Get-Content $RegistryPath -Raw -Encoding UTF8 | ConvertFrom-Json
$entry = $reg.profiles.PSObject.Properties[$Profile]
if (-not $entry) { Die "profile '$Profile' is not registered (known: $(($reg.profiles.PSObject.Properties.Name) -join ', '))" }
$dir = ([string]$entry.Value.desktop_dir).TrimEnd('\')
$curExe = [string]$entry.Value.desktop_exe
$curVer = $null; if ($curExe -and (Test-Path $curExe)) { try { $curVer = [version](Get-Item $curExe).VersionInfo.ProductVersion } catch { } }
# where builds live: next to the build this profile already uses, else under %LOCALAPPDATA%\ClaudeApps (override: CLAUDE_APP_ROOT)
$AppRoot = if ($env:CLAUDE_APP_ROOT) { $env:CLAUDE_APP_ROOT }
           elseif ($curExe -match '^(.*)\\App-[\d.]+\\app\\Claude\.exe$') { $Matches[1] }
           else {
               $other = @($reg.profiles.PSObject.Properties | ForEach-Object { [string]$_.Value.desktop_exe } | Where-Object { $_ -match '^(.*)\\App-[\d.]+\\app\\Claude\.exe$' } | ForEach-Object { ($_ -replace '\\App-[\d.]+\\app\\Claude\.exe$', '') }) | Select-Object -First 1
               if ($other) { $other } else { Join-Path $env:LOCALAPPDATA 'ClaudeApps' }
           }

$feed = $null
try { $feed = if ($env:CLAUDE_UPDATE_FEED_JSON -and (Test-Path $env:CLAUDE_UPDATE_FEED_JSON)) { Get-Content $env:CLAUDE_UPDATE_FEED_JSON -Raw -Encoding UTF8 | ConvertFrom-Json } else { Invoke-RestMethod 'https://api.anthropic.com/api/desktop/win32/x64/msix/latest' -TimeoutSec $(if ($Auto) { 20 } else { 30 }) } } catch { if ($Auto) { Remove-Item (Join-Path $env:USERPROFILE ('.claude-profiles\autoupdate-' + $Profile + '.stamp')) -Force -ErrorAction SilentlyContinue }; Die "could not reach the update feed: $($_.Exception.Message)" }
if (([string]$feed.version) -notmatch '^\d+\.\d+\.\d+$' -or ([string]$feed.url) -notmatch ('^https://downloads\.claude\.ai/releases/win32/x64/' + [regex]::Escape([string]$feed.version) + '/Claude-[0-9a-f]{40}\.msix$')) { Die 'feed answer did not match the expected format' }
$latest = [version]$feed.version
Say ("profile {0}: running {1}; latest published {2}" -f $Profile, $(if ($curVer) { $curVer } else { 'the shared install (no desktop_exe)' }), $latest)
$need = $Force -or -not $curVer -or $latest -gt $curVer
if ($Check) { Say $(if ($need) { 'An update is available: run  claude-app-unpack ' + $Profile } else { 'Already current.' }); exit 0 }
if (-not $need) { Say 'Already current. (-Force to reinstall)'; exit 0 }
$dst = Join-Path $AppRoot ("App-" + $feed.version)
$lock = Join-Path $LogDir 'auto-update.lock'
if ($Auto -and -not $DryRun) {
    $waited = 0
    while ((Test-Path $lock) -and ((Get-Date) - (Get-Item $lock).LastWriteTime).TotalHours -lt 8 -and (Get-Process -Id ([int]('0' + ((Get-Content $lock -ErrorAction SilentlyContinue) -join ''))) -ErrorAction SilentlyContinue) -and $waited -lt 2700) { Start-Sleep -Seconds 20; $waited += 20 }   # another profile's update may be running: wait up to 45 minutes; a lock whose process is gone is ignored
    try { [IO.File]::WriteAllText($lock, [string]$PID) } catch { }
}
try {
if ($DryRun) { Say "DRYRUN: would download $($feed.url), unpack to $dst, set desktop_exe, restart $Profile"; exit 0 }

# 1+2. get a complete, verified build in $dst (an already complete one is reused, never deleted: a profile may be running from it)
if (Test-Build $dst) { Say "build $($feed.version) is already unpacked at $dst; reusing it" }
else {
    $dl = Join-Path $LogDir ('dl-msix\' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Force $dl | Out-Null
    $msix = Join-Path $dl 'Claude.msix'; $tmpDst = $dst + '.tmp-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
    try {
        if ($env:CLAUDE_MSIX_PATH -and (Test-Path $env:CLAUDE_MSIX_PATH)) { Say "using local package $($env:CLAUDE_MSIX_PATH) (test override; still signature-checked)"; Copy-Item $env:CLAUDE_MSIX_PATH $msix -Force }
        else {
            Say "downloading $($feed.url)"
            $curl = Join-Path $env:SystemRoot 'System32\curl.exe'   # present on Windows 10 1803+ and Windows 11: resumes, retries, shows no progress bar
            if (Test-Path $curl) { & $curl -sS -L --fail --retry 4 --retry-delay 3 --max-time 1500 -o $msix $feed.url; if ($LASTEXITCODE -ne 0) { Die "download failed (curl exit $LASTEXITCODE). Check your connection and run the command again." } }
            else { Invoke-WebRequest -Uri $feed.url -OutFile $msix -UseBasicParsing -TimeoutSec 1500 }
        }
        $sig = Get-AuthenticodeSignature $msix
        if ((Get-Item $msix).Length -lt 50MB -or $sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Anthropic') { Die ("package rejected (signature {0}, signer '{1}')" -f $sig.Status, ($sig.SignerCertificate.Subject -replace ',.*', '')) }
        Say ("package verified: {0} MB, signed by {1}" -f [int]((Get-Item $msix).Length / 1MB), ($sig.SignerCertificate.Subject -replace ',.*', ''))
        # MSIX stores file names percent-encoded (the @ant folder is %40ant); they must be decoded for the app to find its native helper
        New-Item -ItemType Directory -Force $AppRoot | Out-Null
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($msix, $tmpDst)
        Get-ChildItem $tmpDst -Recurse -Force | Where-Object { $_.Name -match '%[0-9A-Fa-f]{2}' } | Sort-Object { $_.FullName.Length } -Descending |
            ForEach-Object { Rename-Item -LiteralPath $_.FullName -NewName ([uri]::UnescapeDataString($_.Name)) }
        if (-not (Test-Build $tmpDst)) { Die 'unpacked build is incomplete (exe or native helper missing); nothing was changed' }
        if (Test-Path $dst) { Remove-Item -LiteralPath $dst -Recurse -Force }   # only an incomplete leftover can be here (a complete build was reused above)
        Move-Item -LiteralPath $tmpDst -Destination $dst
    } finally {
        Remove-Item -LiteralPath $dl -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $tmpDst) { Remove-Item -LiteralPath $tmpDst -Recurse -Force -ErrorAction SilentlyContinue }
    }
}
$newExe = Join-Path $dst 'app\Claude.exe'
# whole-window theme layer (see claude-app-theme). Best effort: if this Claude version is not recognised the profile still works, with the in-chat theme only.
$ThemeTool = Join-Path $PSScriptRoot 'claude-app-theme.ps1'
$ThemesOff = Join-Path $env:USERPROFILE '.local\claude-kit\themes-off'   # written by claude-theme-remove; the installer clears it when themes are installed again
if ((Test-Path $ThemeTool) -and -not (Test-Path $ThemesOff)) { try { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ThemeTool -AppDir (Split-Path -Parent $newExe) | ForEach-Object { Say "  $_" } } catch { Say "  theme layer skipped: $($_.Exception.Message)" } }

# 3. switch the profile. The registry is pointed at the new build and the profile is started on it. A running window is closed the normal way
# (it writes its sign-in and session state first), never force-killed while it can still quit; -NoRestart never closes anything; -Auto waits until the profile is idle.
$mains = @(Get-ClaudeProfileMains -DataDir $dir)
function Set-ProfileBuild {
    $r = Get-Content $RegistryPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $r.profiles.$Profile | Add-Member -NotePropertyName desktop_exe -NotePropertyValue $newExe -Force
    Save-Registry $r
    Say "profile $Profile now runs $newExe (previous: $(if ($curExe) { $curExe } else { 'shared install' }))"
    $r
}
if ($Auto -and $mains.Count -gt 0) {
    $reg = Set-ProfileBuild
    $deadline = (Get-Date).AddHours(6); $quiet = 0
    $sampleSec = if ($env:CLAUDE_KIT_QUIET_SAMPLE_SEC) { [int]$env:CLAUDE_KIT_QUIET_SAMPLE_SEC } else { 20 }; $pollSec = if ($env:CLAUDE_KIT_AUTO_POLL_SEC) { [int]$env:CLAUDE_KIT_AUTO_POLL_SEC } else { 40 }
    while ((Get-Date) -lt $deadline) {
        $m = @(Get-ClaudeProfileMains -DataDir $dir)
        if (-not $m.Count) { Say "$Profile was closed; it starts on the new build next time"; break }
        if ($m[0].ExecutablePath -and ($m[0].ExecutablePath -ieq $newExe)) { Say "$Profile already runs the new build"; break }
        if (Test-ProfileQuiet -MainPid ([int]$m[0].ProcessId) -SampleSec $sampleSec) { $quiet++ } else { $quiet = 0 }
        if ($quiet -ge 2) {
            $how = Close-ClaudeProfile -DataDir $dir -MainPid ([int]$m[0].ProcessId); Say "closed $Profile ($how)"
            Start-Sleep -Seconds 3; Start-Process -FilePath $Cc -ArgumentList @('desktop', $Profile) -WindowStyle Hidden; Say "restarted $Profile on the new build"; break
        }
        Start-Sleep -Seconds $pollSec
    }
}
elseif ($NoRestart -or $Auto) {
    $reg = Set-ProfileBuild
    if ($mains.Count -gt 0) { Say "the running window of $Profile was left open; it uses the new build the next time it starts" }
}
else {
    foreach ($p in $mains) { Say "closing $Profile (pid $($p.ProcessId))"; $how = Close-ClaudeProfile -DataDir $dir -MainPid ([int]$p.ProcessId); Say "  closed ($how)" }
    Start-Sleep -Seconds 3
    $reg = Set-ProfileBuild
    Start-Process -FilePath $Cc -ArgumentList @('desktop', $Profile) -WindowStyle Hidden; Say "started $Profile"
}

# 4. keep the previous build for rollback; remove older ones, but only real build folders (App-<version>) that no profile points at
Get-ChildItem $AppRoot -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^App-\d+\.\d+\.\d+$' } |
    Sort-Object { [version]($_.Name -replace '^App-', '') } -Descending | Select-Object -Skip 2 | ForEach-Object {
        $d = $_
        $inUse = @($reg.profiles.PSObject.Properties | Where-Object { ([string]$_.Value.desktop_exe).StartsWith($d.FullName + '\', [StringComparison]::OrdinalIgnoreCase) }).Count
        if ($inUse -eq 0) { Say "removing old build $($d.Name)"; Remove-Item -LiteralPath $d.FullName -Recurse -Force -ErrorAction SilentlyContinue }
    }
Say 'Done.'
} finally { if ($Auto -and (Test-Path $lock)) { try { if ((Get-Content $lock -ErrorAction SilentlyContinue) -eq [string]$PID) { Remove-Item $lock -Force -ErrorAction SilentlyContinue } } catch { } } }
