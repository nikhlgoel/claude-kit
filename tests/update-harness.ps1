# update-harness.ps1 - tests for the profile update and close logic, on a fake PC: tiny stand-in "Claude.exe" programs, a fake registry and a fake update feed.
# Nothing real is touched: USERPROFILE, APPDATA and LOCALAPPDATA point into a temporary folder, no network is used, all fake processes are ended at the end.
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\update-harness.ps1
param([string]$Bin = (Join-Path (Split-Path -Parent $PSScriptRoot) 'bin'))
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:TEMP ('upd-harness-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$home2 = "$root\home"; $builds = "$root\builds"; $data = "$root\data"
New-Item -ItemType Directory -Force "$home2\.claude-profiles", "$home2\.local\bin", "$home2\AppData\Local", "$home2\AppData\Roaming", $builds, $data | Out-Null
$script:fail = 0; $script:n = 0
function Check([string]$name, $ok, $detail) { $script:n++; if ($ok) { "  PASS  $name" } else { "  [FAIL] $name :: $detail"; $script:fail++ } }

# ---- the fake Claude: sleeps (or burns CPU); with FAKE_HONORS_QUIT=1 it quits when <data dir>\theme\quit appears, like the theme layer inside the real app
$src = @'
using System; using System.IO; using System.Threading;
[assembly: System.Reflection.AssemblyFileVersion("@VER@.0")]
[assembly: System.Reflection.AssemblyInformationalVersion("@VER@")]
class P { static void Main(string[] a) {
  string dir = null; foreach (var x in a) if (x.StartsWith("--user-data-dir=")) dir = x.Substring(16).Trim('"');
  bool honors = Environment.GetEnvironmentVariable("FAKE_HONORS_QUIT") == "1", busy = Environment.GetEnvironmentVariable("FAKE_BUSY") == "1";
  if (dir != null) { Directory.CreateDirectory(dir); File.AppendAllText(Path.Combine(dir, "started.txt"), Environment.GetCommandLineArgs()[0] + "\n"); }
  while (true) {
    if (busy) { double d = 0; for (int i = 0; i < 4000000; i++) d += Math.Sqrt(i); } else Thread.Sleep(200);
    if (honors && dir != null) { var q = Path.Combine(dir, "theme", "quit"); if (File.Exists(q)) { File.Delete(q); File.AppendAllText(Path.Combine(dir, "quit-seen.txt"), "1"); return; } }
  } } }
'@
function New-FakeBuild([string]$version) {
    $d = "$builds\App-$version\app"; New-Item -ItemType Directory -Force "$d\resources\app.asar.unpacked\node_modules\@ant\claude-native" | Out-Null
    Set-Content "$d\resources\app.asar.unpacked\node_modules\@ant\claude-native\claude-native-binding.node" 'x'
    $cp = New-Object System.CodeDom.Compiler.CompilerParameters; $cp.GenerateExecutable = $true; $cp.OutputAssembly = "$d\Claude.exe"
    $r = (New-Object Microsoft.CSharp.CSharpCodeProvider).CompileAssemblyFromSource($cp, $src.Replace('@VER@', $version))
    if ($r.Errors.HasErrors) { throw ($r.Errors | Out-String) }
    "$d\Claude.exe"
}
$oldExe = New-FakeBuild '1.0.0'; $newExe = New-FakeBuild '65000.0.0'
Check 'fake builds exist with their own versions' (((Get-Item $oldExe).VersionInfo.ProductVersion -eq '1.0.0') -and ((Get-Item $newExe).VersionInfo.ProductVersion -eq '65000.0.0')) ''

$reg = "$home2\.claude-profiles\registry.json"
function Set-Registry([string]$p1exe, [string]$p2exe) {
    $o = [ordered]@{ schema = 1; profiles = [ordered]@{
        p1 = [ordered]@{ config_dir = $null; desktop_dir = "$data\p1"; surfaces = @('desktop'); desktop_exe = $p1exe }
        p2 = [ordered]@{ config_dir = $null; desktop_dir = "$data\p2"; surfaces = @('desktop'); desktop_exe = $p2exe }
        p3 = [ordered]@{ config_dir = $null; desktop_dir = "$data\p3"; surfaces = @('desktop') } } }
    [IO.File]::WriteAllText($reg, ($o | ConvertTo-Json -Depth 6), (New-Object Text.UTF8Encoding($false)))
}
function Get-Exe([string]$name) { ((Get-Content $reg -Raw | ConvertFrom-Json).profiles.PSObject.Properties[$name]).Value.desktop_exe }
Set-Registry $oldExe $oldExe
[IO.File]::WriteAllText("$home2\.claude-profiles\launcher.txt", (Join-Path $Bin 'claude-desktop-profile.cmd'), (New-Object Text.UTF8Encoding($false)))
$feed = "$root\feed.json"
[IO.File]::WriteAllText($feed, '{"version":"65000.0.0","url":"https://downloads.claude.ai/releases/win32/x64/65000.0.0/Claude-0123456789abcdef0123456789abcdef01234567.msix"}')

# ---- the fake PC's environment (children inherit it)
$save = @{}; foreach ($k in 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CLAUDE_PROFILES_REGISTRY', 'CLAUDE_UPDATE_FEED_JSON', 'CLAUDE_KIT_NO_AUTOUPDATE', 'CLAUDE_KIT_QUIET_SAMPLE_SEC', 'CLAUDE_KIT_AUTO_POLL_SEC', 'FAKE_HONORS_QUIT', 'FAKE_BUSY', 'CLAUDE_DESKTOP_EXE') { $save[$k] = [Environment]::GetEnvironmentVariable($k) }
$env:USERPROFILE = $home2; $env:APPDATA = "$home2\AppData\Roaming"; $env:LOCALAPPDATA = "$home2\AppData\Local"; $env:CLAUDE_PROFILES_REGISTRY = $reg
$env:CLAUDE_UPDATE_FEED_JSON = $feed; $env:CLAUDE_KIT_NO_AUTOUPDATE = '1'; $env:CLAUDE_KIT_QUIET_SAMPLE_SEC = '2'; $env:CLAUDE_KIT_AUTO_POLL_SEC = '2'; $env:FAKE_HONORS_QUIT = '1'; $env:FAKE_BUSY = '0'

function Run-Unpack([string[]]$a) { $o = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $Bin 'claude-app-unpack.ps1') @a 2>&1 | Out-String; [pscustomobject]@{ Out = $o.Trim(); Code = $LASTEXITCODE } }
function Start-Fake([string]$exe, [string]$dir) { $p = Start-Process -FilePath $exe -ArgumentList "--user-data-dir=`"$dir`"" -PassThru; Start-Sleep -Milliseconds 800; $p }
function Wait-Gone([int]$procId, [int]$sec) { for ($i = 0; $i -lt $sec; $i++) { if (-not (Get-Process -Id $procId -ErrorAction SilentlyContinue)) { return $true }; Start-Sleep 1 }; $false }
function Stop-AllFakes { Get-CimInstance Win32_Process -Filter "Name='Claude.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -like "$builds\*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep 1 }
. (Join-Path $Bin 'claude-kit-common.ps1')

try {
    "== check"
    $r = Run-Unpack @('p1', '-Check'); Check '-Check reports a newer build and changes nothing' ($r.Code -eq 0 -and $r.Out -match 'update is available' -and (Get-Exe 'p1') -eq $oldExe) $r.Out

    "== -Auto, profile not running: registered for its next start, nothing is started or closed"
    $r = Run-Unpack @('p1', '-Auto'); Check '-Auto exits 0 and registers the new build' ($r.Code -eq 0 -and (Get-Exe 'p1') -eq $newExe) $r.Out
    Check '...without starting anything' (-not (Test-Path "$data\p1\started.txt") -and @(Get-ClaudeProfileMains -DataDir "$data\p1").Count -eq 0) ''
    Check '...and the previous build stays on disk for rollback' (Test-Path $oldExe) ''
    $r = Run-Unpack @('p1', '-Auto'); Check 'running -Auto again says it is current and changes nothing' ($r.Code -eq 0 -and $r.Out -match 'Already current') $r.Out

    "== -Auto, profile running and idle: restarted onto the new build, closed the normal way"
    Set-Registry $oldExe $oldExe; $env:FAKE_HONORS_QUIT = '1'
    $p = Start-Fake $oldExe "$data\p2"
    $r = Run-Unpack @('p2', '-Auto')
    Check 'the idle profile was asked to quit and quit by itself (no force-kill)' ($r.Out -match 'closed p2 \(quit\)' -and (Test-Path "$data\p2\quit-seen.txt")) $r.Out
    for ($i = 0; $i -lt 15 -and -not (@(Get-ClaudeProfileMains -DataDir "$data\p2" | Where-Object { $_.ExecutablePath -ieq $newExe }).Count); $i++) { Start-Sleep 1 }
    Check 'it was started again on the NEW build' ($r.Out -match 'restarted p2' -and (@(Get-ClaudeProfileMains -DataDir "$data\p2" | Where-Object { $_.ExecutablePath -ieq $newExe }).Count -eq 1)) (($r.Out -split "`n") | Select -Last 4)
    Check '...and the old process is gone' (-not (Get-Process -Id $p.Id -ErrorAction SilentlyContinue)) ''
    Check 'the registry now points p2 at the new build, p1 untouched' ((Get-Exe 'p2') -eq $newExe -and (Get-Exe 'p1') -eq $oldExe) ''
    Stop-AllFakes

    "== -Auto, profile busy: never restarted under the person's hands"
    Set-Registry $oldExe $oldExe; $env:FAKE_BUSY = '1'
    $p = Start-Fake $oldExe "$data\p1"
    $job = Start-Process powershell.exe -ArgumentList @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Bin 'claude-app-unpack.ps1'), 'p1', '-Auto') -PassThru -WindowStyle Hidden
    Start-Sleep 25
    Check 'a busy profile is still running after 25 s (not closed)' ((Get-Process -Id $p.Id -ErrorAction SilentlyContinue) -and -not (Test-Path "$data\p1\quit-seen.txt")) ''
    Check '...but the new build is already registered for its next start' ((Get-Exe 'p1') -eq $newExe) ''
    Stop-Process -Id $job.Id -Force -ErrorAction SilentlyContinue; Stop-AllFakes; $env:FAKE_BUSY = '0'
    Start-Sleep 2; Remove-Item "$env:LOCALAPPDATA\claude-uri-router\auto-update.lock" -Force -ErrorAction SilentlyContinue

    "== -NoRestart never touches a running window"
    Set-Registry $oldExe $oldExe; Remove-Item "$data\p2\quit-seen.txt" -Force -ErrorAction SilentlyContinue
    $p = Start-Fake $oldExe "$data\p2"
    $r = Run-Unpack @('p2', '-NoRestart')
    Check '-NoRestart: still running, not asked to quit, new build registered' ($r.Code -eq 0 -and (Get-Process -Id $p.Id -ErrorAction SilentlyContinue) -and -not (Test-Path "$data\p2\quit-seen.txt") -and (Get-Exe 'p2') -eq $newExe) $r.Out
    Stop-AllFakes

    "== Close-ClaudeProfile"
    $env:FAKE_HONORS_QUIT = '1'; $p = Start-Fake $oldExe "$data\p1"
    $t0 = Get-Date; $how = Close-ClaudeProfile -DataDir "$data\p1" -MainPid $p.Id -QuitWaitSec 10 -CloseWaitSec 2
    Check 'an app that honours the quit request ends by itself' ($how -eq 'quit' -and ((Get-Date) - $t0).TotalSeconds -lt 9 -and -not (Get-Process -Id $p.Id -ErrorAction SilentlyContinue)) $how
    Check '...and the request file is cleaned up' (-not (Test-Path "$data\p1\theme\quit")) ''
    $env:FAKE_HONORS_QUIT = '0'; $p = Start-Fake $oldExe "$data\p1"
    $how = Close-ClaudeProfile -DataDir "$data\p1" -MainPid $p.Id -QuitWaitSec 2 -CloseWaitSec 2
    Check 'an app that ignores both requests is ended only as the last resort' ($how -eq 'forced' -and -not (Get-Process -Id $p.Id -ErrorAction SilentlyContinue)) $how
    Check 'a process that is not there reports gone' ((Close-ClaudeProfile -DataDir "$data\p1" -MainPid 2147483 -QuitWaitSec 1 -CloseWaitSec 1) -eq 'gone') ''
    Check 'a stale request file is not left behind' (-not (Test-Path "$data\p1\theme\quit")) ''

    "== bad feed"
    $good = Get-Content $feed -Raw; [IO.File]::WriteAllText($feed, '{"version":"not-a-version","url":"https://evil.example/x.msix"}')
    $r = Run-Unpack @('p1'); Check 'a feed that does not match the expected format is refused (exit 1)' ($r.Code -eq 1 -and $r.Out -match 'did not match') $r.Out
    $r = Run-Unpack @('p1', '-Auto'); Check '...and the quiet background run just ends (exit 0)' ($r.Code -eq 0) $r.Out
    [IO.File]::WriteAllText($feed, $good)

    "== one shared build folder"
    $r = Run-Unpack @('p3', '-DryRun'); Check 'a profile without its own build reuses the folder the other profiles use' ($r.Out -match [regex]::Escape("unpack to $builds\App-65000.0.0")) $r.Out

    "== the launcher starts the background check (at most every 6 hours, only for own builds)"
    $stub = "$root\binstub"; New-Item -ItemType Directory -Force $stub | Out-Null; Copy-Item "$Bin\*" $stub -Recurse -Force
    Set-Content "$stub\claude-app-unpack.ps1" 'param([string]$Profile,[switch]$Auto) Add-Content "$env:USERPROFILE\stub.log" ("$Profile Auto=$Auto")'
    Set-Registry $oldExe $oldExe; $env:FAKE_HONORS_QUIT = '1'; $env:CLAUDE_DESKTOP_EXE = $oldExe; Remove-Item "$home2\stub.log" -ErrorAction SilentlyContinue
    $env:CLAUDE_KIT_NO_AUTOUPDATE = '1'
    $null = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$stub\claude-desktop-profile.ps1" desktop p1 2>&1; Start-Sleep 4
    Check 'CLAUDE_KIT_NO_AUTOUPDATE=1 turns it off' (-not (Test-Path "$home2\stub.log")) ''
    Stop-AllFakes; Remove-Item Env:\CLAUDE_KIT_NO_AUTOUPDATE
    $null = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$stub\claude-desktop-profile.ps1" desktop p1 2>&1; Start-Sleep 5
    Check 'starting a profile with its own build runs the check once, in the background' ((Test-Path "$home2\stub.log") -and ((Get-Content "$home2\stub.log") -contains 'p1 Auto=True')) (Get-Content "$home2\stub.log" -ErrorAction SilentlyContinue)
    Stop-AllFakes
    $null = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$stub\claude-desktop-profile.ps1" desktop p1 2>&1; Start-Sleep 4
    Check 'starting it again within 6 hours does not check again' (@(Get-Content "$home2\stub.log").Count -eq 1) (Get-Content "$home2\stub.log")
    Stop-AllFakes
    $null = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$stub\claude-desktop-profile.ps1" desktop p3 2>&1; Start-Sleep 4
    Check 'a profile on the shared install is left alone' (@(Get-Content "$home2\stub.log").Count -eq 1) (Get-Content "$home2\stub.log")
    Stop-AllFakes
    (Get-Item "$home2\.claude-profiles\autoupdate-p1.stamp").LastWriteTime = (Get-Date).AddHours(-7)
    $null = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$stub\claude-desktop-profile.ps1" desktop p1 2>&1; Start-Sleep 5
    Check '...but after 6 hours it does' (@(Get-Content "$home2\stub.log").Count -eq 2) (Get-Content "$home2\stub.log")
    Stop-AllFakes

    "== no force-kill left in the update paths"
    $u = Get-Content (Join-Path $Bin 'claude-update.ps1') -Raw; $k = Get-Content (Join-Path $Bin 'claude-app-unpack.ps1') -Raw
    Check 'claude-update closes profiles with Close-ClaudeProfile and never with /F' ($u -match 'Close-ClaudeProfile' -and $u -notmatch 'taskkill[^\n]*/F' -and $u -notmatch 'Stop-Tree \$m') ''
    Check 'claude-app-unpack has no taskkill or Stop-Tree of its own' ($k -notmatch 'taskkill' -and $k -notmatch 'Stop-Tree') ''
} finally {
    Stop-AllFakes
    foreach ($k in $save.Keys) { [Environment]::SetEnvironmentVariable($k, $save[$k]) }
    Remove-Item $root -Recurse -Force -ErrorAction SilentlyContinue
}
""; "$script:n checks, $script:fail failed"
if ($script:fail) { exit 1 }

