# install-claude-uri-router.ps1 [-Remove]
# Registers claude-uri-router.vbs as the HKCU claude:// handler and locks that one registry key
# against rewrites (Claude Desktop re-registers itself on every launch).
# -Remove: unlocks the key and restores the previous handler from the backup .reg file.
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$key    = 'HKCU:\Software\Classes\claude\shell\open\command'
$vbs    = Join-Path $PSScriptRoot 'claude-uri-router.vbs'
$state  = Join-Path $env:LOCALAPPDATA 'claude-uri-router'
$backup = Join-Path $state 'claude-protocol-backup.reg'
$me     = [Security.Principal.WindowsIdentity]::GetCurrent().Name
New-Item -ItemType Directory -Force $state | Out-Null

function Remove-DenyRules {
    # Set-Acl asks for more rights than the deny rule leaves open, so it fails on a key this script locked earlier ("Requested registry access
    # is not allowed"). A handle opened for permission changes only does not.
    $sub = ($key -replace '^HKCU:\\', '')
    $R = [Security.AccessControl.RegistryRights]
    $rk = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($sub, [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, ($R::ChangePermissions -bor $R::ReadPermissions))
    if (-not $rk) { return 0 }
    try {
        $acl = $rk.GetAccessControl()
        $rules = @($acl.Access | Where-Object { $_.AccessControlType -eq 'Deny' -and $_.IdentityReference.Value -eq $me })
        foreach ($r in $rules) { [void]$acl.RemoveAccessRule($r) }
        if ($rules.Count) { $rk.SetAccessControl($acl) }
        return $rules.Count
    } finally { $rk.Close() }
}

if ($Remove) {
    $n = Remove-DenyRules
    "removed $n deny rule(s)"
    if (Test-Path $backup) { reg import $backup | Out-Null; "restored previous handler from $backup" }
    else { "no backup found; the app will re-register itself at next launch" }
    (Get-ItemProperty $key).'(default)'
    return
}

if (-not (Test-Path $key)) { throw "claude:// is not registered yet; start Claude Desktop once, then re-run." }
$current = (Get-ItemProperty $key).'(default)'
if ($current -notmatch 'claude-uri-router') {
    reg export 'HKCU\Software\Classes\claude' $backup /y | Out-Null
    "backup written: $backup"
}
[void](Remove-DenyRules)   # allow rewriting on reinstall

$cmd = 'wscript.exe //B //Nologo "{0}" "%1"' -f $vbs
Set-ItemProperty -Path $key -Name '(default)' -Value $cmd

$acl  = Get-Acl $key
$rule = New-Object Security.AccessControl.RegistryAccessRule($me, 'SetValue,CreateSubKey,Delete', 'ContainerInherit', 'None', 'Deny')
$acl.AddAccessRule($rule)
Set-Acl $key $acl
"handler now : " + (Get-ItemProperty $key).'(default)'
"key locked  : deny SetValue/CreateSubKey/Delete for $me (undo with: install-claude-uri-router.ps1 -Remove)"
