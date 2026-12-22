# claude-desktop-profile.ps1 - a small standalone profile launcher for Claude Desktop (no Cortex needed).
#   claude-desktop-profile list
#   claude-desktop-profile add <name> [-Label "Display name"] [-NoShortcut]   create a profile: folder + registry entry + desktop shortcut (with its own gradient icon)
#   claude-desktop-profile desktop <name>                                       start that profile's Claude Desktop
# A profile = its own Claude Desktop data folder (own sign-in, sessions, settings). New profiles go under the same folder as your existing
# ones, else %LOCALAPPDATA%\ClaudeProfiles (override: CLAUDE_PROFILES_ROOT).
# Registry: ~\.claude-profiles\registry.json (same shape Cortex uses: profiles.<name>.desktop_dir, optional desktop_exe / config_dir).
# desktop_exe: a profile may run its own Claude.exe (for example an unpacked newer build); otherwise the newest shared Squirrel install.
param([Parameter(Position = 0)][string]$Command = 'list', [Parameter(Position = 1)][string]$Name, [string]$Label, [switch]$NoShortcut)
$ErrorActionPreference = 'Stop'
$Utf8 = New-Object Text.UTF8Encoding($false)
$RegistryPath = if ($env:CLAUDE_PROFILES_REGISTRY) { $env:CLAUDE_PROFILES_REGISTRY } else { Join-Path $env:USERPROFILE '.claude-profiles\registry.json' }
$Self = Join-Path $env:USERPROFILE '.local\bin\claude-desktop-profile.cmd'

function Read-Registry {
    if (Test-Path $RegistryPath) { return (Get-Content $RegistryPath -Raw -Encoding UTF8 | ConvertFrom-Json) }
    return [pscustomobject]@{ schema = 1; profiles = [pscustomobject]@{} }
}
function Save-Registry($r) {
    # temp file + swap, with one backup: a crash or a locked file can never leave a truncated registry
    New-Item -ItemType Directory -Force (Split-Path $RegistryPath) | Out-Null
    $tmp = $RegistryPath + '.tmp'
    [IO.File]::WriteAllText($tmp, ($r | ConvertTo-Json -Depth 6), $Utf8)
    if (Test-Path $RegistryPath) { [IO.File]::Replace($tmp, $RegistryPath, ($RegistryPath + '.bak')) } else { Move-Item $tmp $RegistryPath -Force }
}
function Get-ProfilesRoot($r) {
    if ($env:CLAUDE_PROFILES_ROOT) { return $env:CLAUDE_PROFILES_ROOT }
    foreach ($p in $r.profiles.PSObject.Properties) { $d = [string]$p.Value.desktop_dir; if ($d) { $par = Split-Path $d.TrimEnd('\') -Parent; if ($par -and (Test-Path $par)) { return $par } } }
    return (Join-Path $env:LOCALAPPDATA 'ClaudeProfiles')
}
function Get-SharedExe {
    # Where is Claude Desktop? (1) an explicit override, (2) the classic per-user install, (3) the Windows package (MSIX / Microsoft Store), which
    # is how recent versions ship and starts through the "claude-desktop.exe" app-execution alias.
    if ($env:CLAUDE_DESKTOP_EXE -and (Test-Path $env:CLAUDE_DESKTOP_EXE)) { return $env:CLAUDE_DESKTOP_EXE }
    $base = Join-Path $env:LOCALAPPDATA 'AnthropicClaude'
    $apps = Get-ChildItem $base -Directory -Filter 'app-*' -ErrorAction SilentlyContinue | Where-Object { Test-Path (Join-Path $_.FullName 'claude.exe') } |
        Sort-Object { try { [version]($_.Name -replace '^app-', '') } catch { [version]'0.0' } } -Descending
    if ($apps) { return (Join-Path @($apps)[0].FullName 'claude.exe') }
    $stub = Join-Path $base 'claude.exe'; if (Test-Path $stub) { return $stub }
    $alias = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\claude-desktop.exe'
    if (Test-Path $alias) { return $alias }
    try {
        $pk = Get-AppxPackage -ErrorAction Stop | Where-Object { $_.PackageFamilyName -like 'Claude_*' } | Select-Object -First 1
        if ($pk) { $e = Join-Path $pk.InstallLocation 'app\Claude.exe'; if (Test-Path $e) { return $e } }
    } catch { }
    throw "Claude Desktop was not found. Looked for: the classic install (%LOCALAPPDATA%\AnthropicClaude), the Windows package (Microsoft Store / MSIX: %LOCALAPPDATA%\Microsoft\WindowsApps\claude-desktop.exe) and the CLAUDE_DESKTOP_EXE setting. Install it from https://claude.ai/download, or point CLAUDE_DESKTOP_EXE at your Claude.exe. If it IS installed, run this in PowerShell and send me the output: Get-AppxPackage *Claude* | Format-List Name,Version,InstallLocation"
}
function Test-Name([string]$n) {
    if ($n -notmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,30}$') { throw "invalid profile name '$n' (letters, digits, - and _ only, up to 31 characters)" }
    if ($n -match '^(con|prn|aux|nul|com[0-9]|lpt[0-9])$') { throw "'$n' is a reserved Windows device name; pick another profile name" }
}

switch ($Command.ToLower()) {
    'list' {
        $r = Read-Registry
        foreach ($p in $r.profiles.PSObject.Properties) { "{0,-14} {1}{2}" -f $p.Name, $p.Value.desktop_dir, $(if ($p.Value.desktop_exe) { "   (own build: $($p.Value.desktop_exe))" } else { '' }) }
        if (-not @($r.profiles.PSObject.Properties).Count) { 'No profiles yet. Create one: claude-desktop-profile add <name>' }
    }
    'add' {
        if (-not $Name) { throw 'usage: claude-desktop-profile add <name>' }
        Test-Name $Name
        $r = Read-Registry
        if ($r.profiles.PSObject.Properties[$Name]) { throw "profile '$Name' already exists" }
        $dir = Join-Path (Get-ProfilesRoot $r) $Name; New-Item -ItemType Directory -Force $dir | Out-Null
        $cfg = Join-Path $env:USERPROFILE ('.claude-profiles\' + $Name); New-Item -ItemType Directory -Force $cfg | Out-Null
        $r.profiles | Add-Member -NotePropertyName $Name -NotePropertyValue ([pscustomobject]@{ config_dir = $null; desktop_dir = $dir; surfaces = @('desktop'); adopted = (Get-Date -Format 'yyyy-MM-dd') }) -Force
        Save-Registry $r
        $cur = Join-Path $env:USERPROFILE '.claude-profiles\current_profile'
        if (-not (Test-Path $cur)) { [IO.File]::WriteAllText($cur, $Name, $Utf8) }
        "created profile '$Name' -> $dir"
        # this profile's Code sessions read skills from ITS config folder, so give it the theme picker (if the kit's copy is installed)
        $modSrc = Join-Path $env:USERPROFILE '.local\claude-kit\mods\backdrop-themes'
        if (Test-Path $modSrc) { try { $sk = Join-Path $cfg 'skills\backdrop-themes'; New-Item -ItemType Directory -Force $sk | Out-Null; Copy-Item (Join-Path $modSrc '*') $sk -Recurse -Force; 'theme picker installed for this profile (/backdrop in a Code session)' } catch { "could not install the theme picker: $($_.Exception.Message)" } }
        # the chat mods too, when they were installed with the kit
        foreach ($cm in @('cache-keeper', 'goal-meter', 'collision-guard')) {
            $cs = Join-Path $env:USERPROFILE ".local\claude-kit\mods\$cm"
            if (Test-Path $cs) { try { $sk = Join-Path $cfg "skills\$cm"; New-Item -ItemType Directory -Force $sk | Out-Null; Copy-Item (Join-Path $cs '*') $sk -Recurse -Force; "chat mod installed for this profile: $cm" } catch { "could not install ${cm}: $($_.Exception.Message)" } }
        }
        if (-not $NoShortcut) {
            $title = if ($Label) { $Label } else { (Get-Culture).TextInfo.ToTitleCase($Name) }
            $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) ("Claude - $title.lnk")
            $ws = New-Object -ComObject WScript.Shell; $l = $ws.CreateShortcut($lnk)
            $q = $Self.Replace("'", "''")
            $l.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
            $l.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -Command `"& '$q' desktop $Name; if (`$LASTEXITCODE -ne 0) { Write-Host 'Could not start Claude Desktop for $Name.'; pause }`""
            $l.WorkingDirectory = $env:USERPROFILE; $l.WindowStyle = 7; $l.Description = "Claude Desktop - $title profile"
            $iconSrc = Join-Path $PSScriptRoot 'claude-profile-icon.ps1'; $ico = Join-Path $cfg 'profile.ico'; $iconSet = $false
            if (Test-Path $iconSrc) { try { & $iconSrc -Name $title -Out $ico | Out-Null; if (Test-Path $ico) { $l.IconLocation = "$ico,0"; $iconSet = $true } } catch { } }
            if (-not $iconSet) { try { $ex = Get-SharedExe; if ($ex -and $ex -notmatch 'WindowsApps') { $l.IconLocation = $ex + ',0' } } catch { } }
            $l.Save(); "desktop shortcut: $lnk"
            # the same shortcut in the Start Menu, so typing the profile's name (or "Claude") in Windows search finds and opens it
            try { $sm = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'; New-Item -ItemType Directory -Force $sm | Out-Null; Copy-Item $lnk (Join-Path $sm (Split-Path $lnk -Leaf)) -Force; "start menu shortcut: Claude - $title" } catch { "could not add the Start Menu shortcut: $($_.Exception.Message)" }
        }
        "start it with:  claude-desktop-profile desktop $Name   (then sign in once in that window)"
    }
    'desktop' {
        if (-not $Name) { throw 'usage: claude-desktop-profile desktop <name>' }
        $r = Read-Registry; $e = $r.profiles.PSObject.Properties[$Name]
        if (-not $e) { throw "profile '$Name' is not registered (see: claude-desktop-profile list)" }
        $dir = ([string]$e.Value.desktop_dir).TrimEnd('\')
        if (-not $dir) { throw "profile '$Name' has no desktop folder" }
        New-Item -ItemType Directory -Force $dir | Out-Null
        $exe = [string]$e.Value.desktop_exe; if (-not ($exe -and (Test-Path $exe))) { $exe = Get-SharedExe }
        # Same environment Cortex uses: Claude Code sessions started from this window use this profile's own config folder.
        $cfg = if ($e.Value.config_dir) { [string]$e.Value.config_dir } else { Join-Path $env:USERPROFILE ('.claude-profiles\' + $Name) }
        if (Test-Path $cfg) { $env:CLAUDE_CONFIG_DIR = $cfg; $env:CLAUDE_SECURESTORAGE_CONFIG_DIR = $cfg }
        Start-Process -FilePath $exe -ArgumentList @("--user-data-dir=`"$dir`"")
        # A profile that runs its OWN Claude Desktop build looks for a newer one in the background: at most once every 6 hours, never delaying the start, silent without
        # network. A newer build is downloaded and checked first; the profile is restarted onto it only once it has been idle. CLAUDE_KIT_NO_AUTOUPDATE=1 turns this off.
        try {
            $own = [string]$e.Value.desktop_exe
            $au = Join-Path $PSScriptRoot 'claude-app-unpack.ps1'
            if ($own -and (Test-Path $own) -and (Test-Path $au) -and -not $env:CLAUDE_KIT_NO_AUTOUPDATE) {
                $stamp = Join-Path $env:USERPROFILE ('.claude-profiles\autoupdate-' + $Name + '.stamp')
                $due = (-not (Test-Path $stamp)) -or (((Get-Date) - (Get-Item $stamp).LastWriteTime).TotalHours -ge 6)
                if ($due) {
                    [IO.File]::WriteAllText($stamp, (Get-Date -Format 's'))
                    Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', $au, $Name, '-Auto') -WindowStyle Hidden
                }
            }
        } catch { }
        "started $Name ($exe)"
    }
    default { throw "unknown command '$Command' (list | add <name> | desktop <name>)" }
}
