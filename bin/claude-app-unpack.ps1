# claude-app-unpack.ps1 - run a profile on its OWN, newer Claude Desktop build (unpacked from Anthropic's signed MSIX), so the
# profile does not depend on the shared Squirrel install (no auto-update restarts, no claude:// handler takeover, no admin).
#   claude-app-unpack <profile> [-Check] [-Force] [-DryRun] [-NoRestart]
# <profile> is the registry name (see: claude-desktop-profile list). The profile's registry entry gets  desktop_exe  = the unpacked Claude.exe;
# `claude-desktop-profile desktop <profile>` and the claude:// router both launch that exe for that profile only. Other profiles are untouched.
# Safety: the address pattern is checked, the package signature must be Valid and issued to Anthropic or it is deleted unrun, the build is
# unpacked into a temporary folder and only moved into place when complete, the previous build stays on disk for rollback
# (set desktop_exe back), and only builds named App-<version> older than the last two (and not used by any profile) are removed.
param([Parameter(Mandatory = $true, Position = 0)][string]$Profile, [switch]$Check, [switch]$Force, [switch]$DryRun, [switch]$NoRestart)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Windows PowerShell 5.1's progress bar makes downloads crawl in a hidden/non-interactive window
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Utf8 = New-Object Text.UTF8Encoding($false)
$RegistryPath = if ($env:CLAUDE_PROFILES_REGISTRY) { $env:CLAUDE_PROFILES_REGISTRY } else { Join-Path $env:USERPROFILE '.claude-profiles\registry.json' }
$Launcher = (Get-Content (Join-Path $env:USERPROFILE '.claude-profiles\launcher.txt') -Encoding UTF8 -ErrorAction SilentlyContinue | Select-Object -First 1); if (-not $Launcher -or -not (Test-Path $Launcher)) { $Launcher = Join-Path $env:USERPROFILE '.local\bin\cc.cmd' }   # installer writes launcher.txt; otherwise Cortex cc.cmd
$Cc = $Launcher
$LogDir = Join-Path $env:LOCALAPPDATA 'claude-uri-router'; New-Item -ItemType Directory -Force $LogDir | Out-Null
function Say($m) { Write-Host $m; try { Add-Content (Join-Path $LogDir 'update.log') -Encoding UTF8 ("{0:s} [unpack] {1}" -f (Get-Date), $m) } catch { } }
function Die($m) { Say "ERROR: $m"; exit 1 }
function Save-Registry($r) {
    # write to a temp file next to the registry, keep one backup, then swap: a crash or a locked file can never leave a truncated registry
    $tmp = $RegistryPath + '.tmp'
    [IO.File]::WriteAllText($tmp, ($r | ConvertTo-Json -Depth 6), $Utf8)
    if (Test-Path $RegistryPath) { [IO.File]::Replace($tmp, $RegistryPath, ($RegistryPath + '.bak-unpack')) } else { Move-Item $tmp $RegistryPath -Force }
}
function Test-Build([string]$d) { (Test-Path (Join-Path $d 'app\Claude.exe')) -and (Test-Path (Join-Path $d 'app\resources\app.asar.unpacked\node_modules\@ant\claude-native\claude-native-binding.node')) }
function Stop-Tree([int]$ProcId) { $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'; try { & taskkill.exe /PID $ProcId /T /F *> $null } catch { } finally { $ErrorActionPreference = $old } }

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
           else { Join-Path $env:LOCALAPPDATA 'ClaudeApps' }

$feed = $null
try { $feed = Invoke-RestMethod 'https://api.anthropic.com/api/desktop/win32/x64/msix/latest' -TimeoutSec 30 } catch { Die "could not reach the update feed: $($_.Exception.Message)" }
if (([string]$feed.version) -notmatch '^\d+\.\d+\.\d+$' -or ([string]$feed.url) -notmatch ('^https://downloads\.claude\.ai/releases/win32/x64/' + [regex]::Escape([string]$feed.version) + '/Claude-[0-9a-f]{40}\.msix$')) { Die 'feed answer did not match the expected format' }
$latest = [version]$feed.version
Say ("profile {0}: running {1}; latest published {2}" -f $Profile, $(if ($curVer) { $curVer } else { 'the shared install (no desktop_exe)' }), $latest)
$need = $Force -or -not $curVer -or $latest -gt $curVer
if ($Check) { Say $(if ($need) { 'An update is available: run  claude-app-unpack ' + $Profile } else { 'Already current.' }); exit 0 }
if (-not $need) { Say 'Already current. (-Force to reinstall)'; exit 0 }
$dst = Join-Path $AppRoot ("App-" + $feed.version)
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

# 3. switch the profile: close ONLY this profile's window(s) (exact folder match), point the registry at the new exe, start it again
$running = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -match '^claude\.exe$' -and $_.CommandLine -and $_.CommandLine -notmatch '--type=' -and
    $_.CommandLine -match '--user-data-dir=(?:"([^"]+)"|(\S+))' -and (($(if ($Matches[1]) { $Matches[1] } else { $Matches[2] })).TrimEnd('\') -ieq $dir) })
foreach ($p in $running) { Say "closing $Profile (pid $($p.ProcessId))"; Stop-Tree $p.ProcessId }
Start-Sleep -Seconds 3
$reg = Get-Content $RegistryPath -Raw -Encoding UTF8 | ConvertFrom-Json
$reg.profiles.$Profile | Add-Member -NotePropertyName desktop_exe -NotePropertyValue $newExe -Force
Save-Registry $reg
Say "profile $Profile now runs $newExe (previous: $(if ($curExe) { $curExe } else { 'shared install' }))"
if (-not $NoRestart) { Start-Process -FilePath $Cc -ArgumentList @('desktop', $Profile) -WindowStyle Hidden; Say "started $Profile" }

# 4. keep the previous build for rollback; remove older ones, but only real build folders (App-<version>) that no profile points at
Get-ChildItem $AppRoot -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^App-\d+\.\d+\.\d+$' } |
    Sort-Object { [version]($_.Name -replace '^App-', '') } -Descending | Select-Object -Skip 2 | ForEach-Object {
        $d = $_
        $inUse = @($reg.profiles.PSObject.Properties | Where-Object { ([string]$_.Value.desktop_exe).StartsWith($d.FullName + '\', [StringComparison]::OrdinalIgnoreCase) }).Count
        if ($inUse -eq 0) { Say "removing old build $($d.Name)"; Remove-Item -LiteralPath $d.FullName -Recurse -Force -ErrorAction SilentlyContinue }
    }
Say 'Done.'
