# Install-ClaudeKit.ps1 - installs the Claude multi-profile kit for the current Windows user.
#   Install.cmd                      double-click: interactive, asks before each optional step
#   Install-ClaudeKit.ps1 -Yes       install everything recommended without asking
#   Install-ClaudeKit.ps1 -DryRun    show what would happen, change nothing
#   Install-ClaudeKit.ps1 -Uninstall remove the kit (files, theme mod, router, keeper, weekly task); profiles and data are NOT touched
#   Install-ClaudeKit.ps1 -RemoveThemes  remove ONLY the theme system (picker, whole-window layer, saved theme); the rest of the kit and Claude stay as they are
# Nothing here needs administrator rights, reads tokens, or sends data anywhere. Files that already exist and differ are backed up first.
param([switch]$Yes, [switch]$DryRun, [switch]$Uninstall, [switch]$RemoveThemes)
$ErrorActionPreference = 'Stop'
$Kit = $PSScriptRoot
$UserHome = $env:USERPROFILE
$Bin = Join-Path $UserHome '.local\bin'
$CP = Join-Path $UserHome '.claude-profiles'
$ManifestFile = Join-Path $Bin 'claude-kit-files.txt'
$Startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\claude-profile-keeper.vbs'
$TaskName = 'Claude Doctor Weekly'
$Enc = New-Object Text.UTF8Encoding($false)
$Sandbox = [bool]$env:CLAUDE_KIT_SANDBOX   # test mode: only touches files under USERPROFILE; skips PATH, registry, Startup, scheduled task, shortcuts
function Say($m) { Write-Host $m }
function Step($m) { Write-Host ''; Write-Host "== $m" -ForegroundColor Cyan }
function Ask([string]$q, [bool]$default) {
    if ($Yes) { return $default }
    $d = if ($default) { 'Y/n' } else { 'y/N' }
    $a = Read-Host "$q [$d]"
    if (-not $a) { return $default }
    return ($a -match '^(y|yes|j|ja)$')
}
function Do-It([string]$what, [scriptblock]$act) { if ($DryRun) { Say "  (dry run) $what" } else { & $act; Say "  done: $what" } }
function Do-System([string]$what, [scriptblock]$act) { if ($Sandbox) { Say "  (sandbox) skipped: $what" } else { Do-It $what $act } }

function Get-RegistryProfiles { $rp = Join-Path $CP 'registry.json'; if (Test-Path $rp) { try { return @((Get-Content $rp -Raw -Encoding UTF8 | ConvertFrom-Json).profiles.PSObject.Properties) } catch { } }; return @() }
function Get-ConfigDir($p) { if ($p.Value.config_dir) { return [string]$p.Value.config_dir }; return (Join-Path $CP $p.Name) }
if ($PSVersionTable.PSVersion.Major -lt 5) { throw 'Windows PowerShell 5.1 or newer is required.' }
$bad = @('C:\Windows\System32', 'C:\Windows') | Where-Object { $Kit -like "$_*" }
if ($bad) { throw 'Run the installer from the unzipped kit folder, not from a system folder.' }

# ---------------------------------------------------------------- themes only
if ($RemoveThemes) {
    Step 'Removing the theme system (Claude, profiles and the other kit tools stay)'
    $rt = Join-Path $Bin 'claude-theme-remove.ps1'; if (-not (Test-Path $rt)) { $rt = Join-Path $Kit 'bin\claude-theme-remove.ps1' }
    if (-not (Test-Path $rt)) { throw 'claude-theme-remove.ps1 was not found in the kit.' }
    $ra = @(); if ($Yes) { $ra += '-Yes' }; if ($DryRun) { $ra += '-DryRun' }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $rt @ra
    return
}

# ---------------------------------------------------------------- uninstall
if ($Uninstall) {
    Step 'Uninstalling the kit (profiles, sign-ins and sessions are not touched)'
    if (Test-Path (Join-Path $Bin 'install-claude-uri-router.ps1')) { Do-System 'unroute claude:// (restores the previous handler)' { & (Join-Path $Bin 'install-claude-uri-router.ps1') -Remove | Out-Null } }
    # give every profile's own Claude Desktop build its original files back (the whole-window theme layer), while the tool that knows how is still here
    $themeTool = Join-Path $Bin 'claude-app-theme.ps1'
    if (Test-Path $themeTool) {
        foreach ($p in (Get-RegistryProfiles)) {
            $pexe = [string]$p.Value.desktop_exe
            if ($pexe -and (Test-Path -LiteralPath $pexe)) { Do-System "restore the original Claude Desktop files of profile $($p.Name)" { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $themeTool -AppDir (Split-Path -Parent $pexe) -Remove } }
        }
    }
    # only the keeper started from THIS install folder (never another copy, another user's, or one the sandbox test could see)
    $keeperPath = [regex]::Escape((Join-Path $Bin 'claude-profile-keeper.ps1'))
    Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match $keeperPath -and $_.Name -match 'powershell' } | ForEach-Object { $pid0 = $_.ProcessId; Do-System "stop keeper (pid $pid0)" { Stop-Process -Id $pid0 -Force -ErrorAction SilentlyContinue } }
    if (Test-Path $Startup) { Do-System 'remove keeper login entry' { Remove-Item $Startup -Force } }
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Do-System 'remove weekly check task' { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false } }
    $modCopies = @()
    foreach ($mn in @('backdrop-themes', 'cache-keeper', 'goal-meter', 'collision-guard')) {
        $modCopies += (Join-Path $UserHome ".claude\skills\$mn"), (Join-Path $UserHome ".local\claude-kit\mods\$mn")
        foreach ($p in (Get-RegistryProfiles)) { $sk = Join-Path (Get-ConfigDir $p) 'skills'; if (-not (Test-Path $sk) -or -not (Get-Item $sk -Force).LinkType) { $modCopies += (Join-Path $sk $mn) } }
    }
    foreach ($mod in ($modCopies | Select-Object -Unique)) { if (Test-Path -LiteralPath $mod) { Do-It "remove theme mod copy $mod" { Remove-Item -LiteralPath $mod -Recurse -Force } } }
    if (Test-Path $ManifestFile) { foreach ($n in (Get-Content $ManifestFile -Encoding UTF8)) { $p = Join-Path $Bin $n; if ($n -and (Test-Path $p)) { Do-It "remove $n" { Remove-Item $p -Force } } }; Do-It 'remove manifest' { Remove-Item $ManifestFile -Force } }
    $lt = Join-Path $CP 'launcher.txt'; if (Test-Path $lt) { Do-It 'remove launcher.txt' { Remove-Item $lt -Force } }
    $off = Join-Path $UserHome '.local\claude-kit\themes-off'; if (Test-Path $off) { Do-It 'remove the themes-off marker' { Remove-Item $off -Force } }
    # put the plain "Claude" Start Menu entry back (the newest hidden copy) and stop hiding it
    $hm = Join-Path $UserHome '.local\claude-kit\hide-default-claude-shortcut'; if (Test-Path $hm) { Do-It 'stop hiding the plain Claude Start Menu entry' { Remove-Item $hm -Force } }
    $hd = Join-Path $UserHome '.local\claude-kit\hidden-shortcuts'
    if (Test-Path $hd) {
        $back = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Claude.lnk'
        $newest = Get-ChildItem $hd -Filter 'Claude-*.lnk' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if ($newest -and -not (Test-Path -LiteralPath $back)) { Do-It 'restore the plain Claude Start Menu entry' { Copy-Item -LiteralPath $newest.FullName -Destination $back -Force } }
        Do-It 'remove the hidden-shortcuts folder' { Remove-Item $hd -Recurse -Force }
    }
    Say ''; Say 'Uninstalled. Backups of anything the installer replaced are in ~\.local\bin\kit-backup\ (restore by copying back).'
    return
}

# ---------------------------------------------------------------- checks
Step 'Checking this PC'
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) { Say "  Node.js: $((& node --version))" } else { Say '  Node.js: not found. Only claude-doctor and claude-usage need it (optional). Install the LTS from https://nodejs.org, then run this installer again.' }
$desk = Join-Path $env:LOCALAPPDATA 'AnthropicClaude'
$alias = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\claude-desktop.exe'
$script:PackagedInstall = (-not (Test-Path $desk)) -and (Test-Path $alias)
if (Test-Path $desk) { Say '  Claude Desktop: found (classic install)' }
elseif ($script:PackagedInstall) { Say '  Claude Desktop: found (Windows package / Microsoft Store). Windows updates it; profiles are started through its claude-desktop.exe alias.' }
else { Say '  Claude Desktop: not found. Install it from https://claude.ai/download and sign in once, then re-run (the kit still installs).' }
Say "  Kit folder: $Kit"
if ($DryRun) { Say '  DRY RUN: nothing will be changed.' }

# ---------------------------------------------------------------- files
Step 'Installing scripts to ~\.local\bin'
$src = Join-Path $Kit 'bin'
if (-not (Test-Path $src)) { throw "kit is incomplete: $src is missing" }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'; $backed = $false
$names = @()
Do-It "create $Bin" { New-Item -ItemType Directory -Force $Bin | Out-Null }
foreach ($f in (Get-ChildItem $src -File)) {
    $names += $f.Name; $dst = Join-Path $Bin $f.Name
    $differs = (Test-Path $dst) -and ((Get-FileHash $dst).Hash -ne (Get-FileHash $f.FullName).Hash)
    if ($differs) { $bk = Join-Path $Bin "kit-backup\$stamp"; Do-It "back up existing $($f.Name)" { New-Item -ItemType Directory -Force $bk | Out-Null; Copy-Item $dst (Join-Path $bk $f.Name) -Force }; $backed = $true }
    if (-not (Test-Path $dst) -or $differs) { Do-It "install $($f.Name)" { Copy-Item $f.FullName $dst -Force } }
}
$themeSrc = Join-Path $src 'app-theme'
if (Test-Path $themeSrc) {
    $themeDst = Join-Path $Bin 'app-theme'
    foreach ($tf in (Get-ChildItem $themeSrc -File)) {
        $names += ('app-theme\' + $tf.Name); $td = Join-Path $themeDst $tf.Name
        if (-not (Test-Path $td) -or ((Get-FileHash $td).Hash -ne (Get-FileHash $tf.FullName).Hash)) { Do-It "install app-theme\$($tf.Name)" { New-Item -ItemType Directory -Force $themeDst | Out-Null; Copy-Item $tf.FullName $td -Force } }
    }
}
Do-It 'record installed file list' { [IO.File]::WriteAllLines($ManifestFile, $names, $Enc) }
$onPath = ([Environment]::GetEnvironmentVariable('Path', 'User') -split ';') -contains $Bin
if (-not $onPath) {
    if (Ask 'Add ~\.local\bin to your PATH so you can type claude-doctor, claude-update, ... anywhere?' $true) {
        Do-System 'add to user PATH' { [Environment]::SetEnvironmentVariable('Path', ((([Environment]::GetEnvironmentVariable('Path', 'User')).TrimEnd(';')) + ';' + $Bin), 'User') }
        Say '  (open a NEW terminal window for the PATH change to apply)'
    }
}
Do-It 'point the scripts at the kit launcher' { New-Item -ItemType Directory -Force $CP | Out-Null; [IO.File]::WriteAllText((Join-Path $CP 'launcher.txt'), (Join-Path $Bin 'claude-desktop-profile.cmd'), $Enc) }

# ---------------------------------------------------------------- mod source
$modSrc = Join-Path $Kit 'mods\backdrop-themes'
$modStable = Join-Path $UserHome '.local\claude-kit\mods\backdrop-themes'
$installMod = $false
if (Test-Path $modSrc) {
    Step 'Theme picker mod (backdrop-themes)'
    $installMod = Ask 'Install the theme picker (type /backdrop in a Code session; needs a Claude Desktop that supports backdrops)?' $true
    if ($installMod) { $off = Join-Path $UserHome '.local\claude-kit\themes-off'; if (Test-Path $off) { Do-It 'allow themes again (clear the themes-off marker)' { Remove-Item $off -Force } } }
    if ($installMod) { Do-It "keep a copy for new profiles at $modStable" { New-Item -ItemType Directory -Force $modStable | Out-Null; Copy-Item (Join-Path $modSrc '*') $modStable -Recurse -Force } }
}
# the chat mods (separate from the themes: either can be installed without the other)
$ChatMods = @('cache-keeper', 'goal-meter', 'collision-guard') | Where-Object { Test-Path (Join-Path $Kit "mods\$_") }
$installChat = $false
if (@($ChatMods).Count) {
    Step 'Chat mods (cache-keeper, goal-meter, collision-guard)'
    Say '  cache-keeper     keeps a long chat''s prompt cache warm during your breaks, by itself. A keep-alive costs about a tenth of what re-reading the chat'
    Say '                   from cold costs; it uses a little of your usage and stops near your limits. Check it with /keepwarm status, turn off with /keepwarm off.'
    Say '  goal-meter       a progress bar above the prompt while a /goal runs.'
    Say '  collision-guard  asks before one chat overwrites a file another chat edited in the last 30 minutes (chats of the same profile).'
    $installChat = Ask 'Install the three chat mods?' $true
    if ($installChat) {
        foreach ($cm in $ChatMods) {
            $cs = Join-Path $UserHome ".local\claude-kit\mods\$cm"
            Do-It "keep a copy for new profiles at $cs" { New-Item -ItemType Directory -Force $cs | Out-Null; Copy-Item (Join-Path $Kit "mods\$cm\*") $cs -Recurse -Force }
        }
    }
}
# ---------------------------------------------------------------- profiles
Step 'Profiles'
$launcher = Join-Path $Bin 'claude-desktop-profile.cmd'
$have = @()
if (Test-Path (Join-Path $CP 'registry.json')) { try { $have = @((Get-Content (Join-Path $CP 'registry.json') -Raw -Encoding UTF8 | ConvertFrom-Json).profiles.PSObject.Properties.Name) } catch { } }
if ($have.Count) { Say "  Existing profiles found: $($have -join ', ') (kept as they are)" }
elseif (-not $DryRun) {
    $names2 = if ($Yes) { 'main' } else { Read-Host 'Name your first profile (letters/digits, for example your own name; Enter for "main")' }
    if (-not $names2) { $names2 = 'main' }
    try { if ($Sandbox) { & $launcher add $names2 -NoShortcut } else { & $launcher add $names2 } } catch { Say "  could not create the profile: $($_.Exception.Message)" }
} else { Say '  (dry run) would offer to create a first profile' }

# ---------------------------------------------------------------- mod into every profile
if ($installMod -or $installChat) {
    Step 'Installing the mods into your profiles'
    # A profile's Code sessions read skills from THAT profile's config folder, so each one needs its own copy
    # (a profile whose skills folder is a link to ~\.claude\skills already sees the shared copy).
    $skillRoots = @((Join-Path $UserHome '.claude\skills'))
    foreach ($p in (Get-RegistryProfiles)) { $sk = Join-Path (Get-ConfigDir $p) 'skills'; if (-not (Test-Path $sk) -or -not (Get-Item $sk -Force).LinkType) { $skillRoots += $sk } }
    $toInstall = @(); if ($installMod) { $toInstall += [pscustomobject]@{ Name = 'backdrop-themes'; Src = $modSrc } }
    if ($installChat) { foreach ($cm in $ChatMods) { $toInstall += [pscustomobject]@{ Name = $cm; Src = (Join-Path $Kit "mods\$cm") } } }
    foreach ($m in $toInstall) {
        foreach ($root in ($skillRoots | Select-Object -Unique)) {
            $t2 = Join-Path $root $m.Name; $from = $m.Src
            Do-It "install $($m.Name) to $t2" { New-Item -ItemType Directory -Force $t2 | Out-Null; Copy-Item (Join-Path $from '*') $t2 -Recurse -Force }
        }
    }
}
# ---------------------------------------------------------------- own Desktop build = whole-window themes
if ($installMod -and -not $DryRun) {
    $unpackTool = Join-Path $Bin 'claude-app-unpack.ps1'
    $todo = @(); foreach ($p in (Get-RegistryProfiles)) { $ex = [string]$p.Value.desktop_exe; if (-not ($ex -and (Test-Path -LiteralPath $ex))) { $todo += $p.Name } }
    if ((Test-Path $unpackTool) -and $todo.Count) {
        Step 'Optional: themes over the WHOLE Claude window (sidebar and top bar too)'
        Say '  Claude Desktop only themes the chat area by itself. If a profile runs its OWN copy of Claude Desktop, the kit can paint your theme over the whole'
        Say '  window in every session. That means a one-time download of about 320 MB from Anthropic (signature checked, no admin rights), and a small change'
        Say '  to that profile''s own copy only: Windows then no longer shows Anthropic''s signature on that one file. The shared Claude install is never touched.'
        Say '  Undo any time: claude-app-theme <name> -Remove, or this installer with -Uninstall. Later: claude-app-unpack <name>.'
        $noDesktop = (-not (Test-Path $desk)) -and (-not $script:PackagedInstall)
        if ($noDesktop) { Say '  Claude Desktop is not installed on this PC, so this step also installs it: the kit downloads Anthropic''s own signed copy for your profile.' }
        foreach ($name in $todo) {
            # -Yes never starts a 320 MB download for a profile that exists already; it does so only when Claude Desktop is not installed at all
            $defaultOwn = if ($Yes) { $noDesktop } else { ($todo.Count -eq 1 -or $noDesktop) }
            if (Ask "Run profile '$name' on its own Claude Desktop build with whole-window themes?" $defaultOwn) {
                Do-System "download and set up the own build for $name" { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $unpackTool $name }
            }
        }
    }
}
# ---------------------------------------------------------------- optional system pieces
Step 'Optional: sign-in links go to the right profile (claude:// router)'
Say '  When a sign-in page says "open Claude", Windows may open the wrong profile. The router sends the link to the profile that is waiting.'
Say '  It changes ONE per-user registry key (backup is saved; undo = this installer with -Uninstall). Start Claude Desktop once first so the key exists.'
if ($script:PackagedInstall) { Say '  NOTE: the Windows package registers its own claude:// handler. Install the router only if sign-in links open the wrong profile, and run claude-doctor afterwards.' }
if (Ask 'Install the router?' $false) { Do-System 'install router' { & (Join-Path $Bin 'install-claude-uri-router.ps1') | Out-Null } }

Step 'Optional: profile keeper (restores your profiles after an update restart)'
Say '  If Claude Desktop updates itself it can come back as a blank default window. The keeper (hidden, starts at login) closes it and reopens your profiles.'
if (Ask 'Install the keeper?' $false) {
    Do-System 'create login entry and start keeper' {
        $vbs = @'
' Starts the Claude profile keeper hidden at login (skips if one is already running).
Set sh = CreateObject("WScript.Shell")
Set wmi = GetObject("winmgmts:\\.\root\cimv2")
Set procs = wmi.ExecQuery("SELECT ProcessId FROM Win32_Process WHERE Name='powershell.exe' AND CommandLine LIKE '%claude-profile-keeper.ps1%'")
If procs.Count = 0 Then
  sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.local\bin\claude-profile-keeper.ps1""", 0, False
End If
'@
        New-Item -ItemType Directory -Force (Split-Path $Startup) | Out-Null
        [IO.File]::WriteAllText($Startup, $vbs, $Enc)
        Start-Process wscript.exe -ArgumentList '//B', '//Nologo', "`"$Startup`""
    }
}

Step 'Optional: keep the plain "Claude" entry out of the Start Menu and search'
Say '  Windows search lists your profiles ("Claude - <Name>") and also the plain "Claude" entry, which opens the DEFAULT profile. Claude Desktop recreates it'
Say '  on every launch or update. This moves it out of the Start Menu (to ~\.local\claude-kit\hidden-shortcuts, nothing is deleted); the profile keeper repeats it.'
Say '  Start the keeper (previous step) to keep it hidden after updates. Undo: move the file back, or -Uninstall.'
if (Ask 'Hide the plain "Claude" Start Menu entry?' $true) {
    Do-It 'hide the plain Claude entry' {
        $mk = Join-Path $UserHome '.local\claude-kit\hide-default-claude-shortcut'
        New-Item -ItemType Directory -Force (Split-Path $mk) | Out-Null; [IO.File]::WriteAllText($mk, 'present', $Enc)
        $lnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Claude.lnk'
        if (Test-Path -LiteralPath $lnk) {
            $sh = New-Object -ComObject WScript.Shell; $l = $sh.CreateShortcut($lnk)
            if ($l.TargetPath -match 'claude\.exe$' -and -not $l.Arguments) {
                $dest = Join-Path $UserHome '.local\claude-kit\hidden-shortcuts'; New-Item -ItemType Directory -Force $dest | Out-Null
                Move-Item -LiteralPath $lnk -Destination (Join-Path $dest ('Claude-' + $stamp + '.lnk')) -Force
            }
        }
    }
}

Step 'Optional: weekly health check (claude-doctor, read-only, logs to a file)'
if (Ask 'Create the weekly check task (Mondays 10:00, runs when the PC is next on)?' $false) {
    Do-System 'create scheduled task' {
        $vbsPath = Join-Path $Bin 'claude-doctor-weekly.vbs'
        schtasks /Create /TN $TaskName /TR "wscript.exe //B //Nologo `"$vbsPath`"" /SC WEEKLY /D MON /ST 10:00 /F | Out-Null
        try { $t = Get-ScheduledTask -TaskName $TaskName; $s = $t.Settings; $s.StartWhenAvailable = $true; $s.DisallowStartIfOnBatteries = $false; $s.StopIfGoingOnBatteries = $false; Set-ScheduledTask -TaskName $TaskName -Settings $s | Out-Null } catch { }
    }
}

# ---------------------------------------------------------------- finish
Step 'Finished'
if (-not $DryRun -and $node) {
    Say '  Health check:'
    try { & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Bin 'claude-doctor.ps1') 2>&1 | Select-String 'warn|FAIL|Summary' | ForEach-Object { '    ' + $_.Line.Trim() } } catch { Say "    (doctor could not run: $($_.Exception.Message))" }
}
Say ''
Say 'Next steps:'
Say '  1. Open a NEW terminal. Commands: claude-desktop-profile list | add <name> | desktop <name>,  claude-doctor,  claude-update,  claude-usage'
Say '  2. Start your profile (desktop shortcut "Claude - <Name>") and sign in once in that window.'
Say '  3. In a Code session type /backdrop to pick a theme. With a profile on its own Claude Desktop build (claude-app-unpack <name>) the theme covers the whole window in every session.'
Say '  4. Read README.md in this folder for updating, themes and undo.'
