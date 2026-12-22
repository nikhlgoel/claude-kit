# claude-kit-common.ps1 - small helpers shared by the kit's scripts (dot-sourced, never run by itself).

# Close one Claude Desktop profile the way a person would quit it, so it can write its sign-in and session state before it ends.
# A force-kill in the middle of a token refresh can lose the new token, and the next start then needs a full sign-in again.
#   1. a file named "quit" in the profile's theme folder: the theme layer inside the app answers it with the app's own quit (the tray menu's Quit)
#   2. the close-button request to the main window only (a build without the theme layer; the app may only hide itself in the tray)
#   3. only if the app is still there after that: end the process tree
# Returns 'gone' (was not running), 'quit', 'closed' or 'forced'.
function Close-ClaudeProfile {
    param([Parameter(Mandatory = $true)][string]$DataDir, [Parameter(Mandatory = $true)][int]$MainPid, [int]$QuitWaitSec = 25, [int]$CloseWaitSec = 8)
    function Alive([int]$p) { [bool](Get-Process -Id $p -ErrorAction SilentlyContinue) }
    if (-not (Alive $MainPid)) { return 'gone' }
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try {
        $q = Join-Path $DataDir 'theme\quit'
        try { New-Item -ItemType Directory -Force (Split-Path -Parent $q) | Out-Null; [IO.File]::WriteAllText($q, 'quit') } catch { }
        for ($i = 0; $i -lt $QuitWaitSec -and (Alive $MainPid); $i++) { Start-Sleep -Seconds 1 }
        Remove-Item -LiteralPath $q -Force -ErrorAction SilentlyContinue
        if (-not (Alive $MainPid)) { return 'quit' }
        & taskkill.exe /PID $MainPid *> $null
        for ($i = 0; $i -lt $CloseWaitSec -and (Alive $MainPid); $i++) { Start-Sleep -Seconds 1 }
        if (-not (Alive $MainPid)) { return 'closed' }
        & taskkill.exe /PID $MainPid /T /F *> $null
        return 'forced'
    } finally { $ErrorActionPreference = $old }
}

# The main (non --type) Claude Desktop processes whose --user-data-dir is exactly $DataDir.
function Get-ClaudeProfileMains {
    param([Parameter(Mandatory = $true)][string]$DataDir)
    $want = $DataDir.TrimEnd('\')
    @(Get-CimInstance Win32_Process -Filter "Name='claude.exe'" -ErrorAction SilentlyContinue | Where-Object {
        $_.CommandLine -and $_.CommandLine -notmatch '--type=' -and $_.CommandLine -match '--user-data-dir=(?:"([^"]+)"|(\S+))' -and (($(if ($Matches[1]) { $Matches[1] } else { $Matches[2] })).TrimEnd('\') -ieq $want) })
}

# CPU seconds used so far by a process and everything below it.
function Get-TreeCpuSeconds {
    param([Parameter(Mandatory = $true)][int]$RootPid)
    $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Select-Object ProcessId, ParentProcessId)
    $ids = New-Object 'System.Collections.Generic.HashSet[int]'; [void]$ids.Add($RootPid)
    do { $n = $ids.Count; foreach ($p in $all) { if ($ids.Contains([int]$p.ParentProcessId)) { [void]$ids.Add([int]$p.ProcessId) } } } while ($ids.Count -ne $n)
    $t = 0.0; foreach ($i in $ids) { $pr = Get-Process -Id $i -ErrorAction SilentlyContinue; if ($pr -and $pr.CPU) { $t += $pr.CPU } }
    $t
}

# True when the profile has been idle: the whole tree used under $MaxCpuFraction of one core over $SampleSec seconds (nothing is answering or running a tool).
function Test-ProfileQuiet {
    param([Parameter(Mandatory = $true)][int]$MainPid, [int]$SampleSec = 20, [double]$MaxCpuFraction = 0.06)
    $a = Get-TreeCpuSeconds -RootPid $MainPid; Start-Sleep -Seconds $SampleSec; $b = Get-TreeCpuSeconds -RootPid $MainPid
    (($b - $a) / $SampleSec) -lt $MaxCpuFraction
}
