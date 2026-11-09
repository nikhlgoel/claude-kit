' Hidden launcher for claude-uri-router.ps1 (avoids a flashing console window).
' Registered as the claude:// handler:  wscript.exe //B //Nologo "<this file>" "%1"
Option Explicit
Dim sh, fso, url, ps1, cmd
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
url = ""
If WScript.Arguments.Count > 0 Then url = WScript.Arguments(0)
' A double quote in the URL could break out of the quoted argument below: refuse it.
If InStr(url, Chr(34)) > 0 Then WScript.Quit 2
ps1 = fso.BuildPath(fso.GetParentFolderName(WScript.ScriptFullName), "claude-uri-router.ps1")
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File " & Chr(34) & ps1 & Chr(34) & " " & Chr(34) & url & Chr(34)
sh.Run cmd, 0, False
