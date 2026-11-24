' claude-doctor-weekly.vbs - runs the audit-only doctor hidden and appends the result to a log.
' No -Fix: it never changes anything. Log: %LOCALAPPDATA%\claude-uri-router\doctor-weekly.log
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
bin = fso.GetParentFolderName(WScript.ScriptFullName)
logDir = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\claude-uri-router"
If Not fso.FolderExists(logDir) Then fso.CreateFolder logDir
logFile = logDir & "\doctor-weekly.log"
' rotate when larger than 512 KB
If fso.FileExists(logFile) Then
  If fso.GetFile(logFile).Size > 524288 Then
    If fso.FileExists(logFile & ".old") Then fso.DeleteFile logFile & ".old"
    fso.MoveFile logFile, logFile & ".old"
  End If
End If
cmd = "cmd /c ""chcp 65001 >nul & echo ===== %date% %time% ===== >> """ & logFile & """ & powershell -NoProfile -ExecutionPolicy Bypass -File """ & bin & "\claude-doctor.ps1"" >> """ & logFile & """ 2>&1"""
sh.Run cmd, 0, True
' keep the usage dashboard/summary fresh too (read-only on transcripts)
sh.Run "cmd /c chcp 65001 >nul & node """ & bin & "\claude-usage.js"" --html >> """ & logFile & """ 2>&1 & node """ & bin & "\claude-usage.js"" --summary >> """ & logFile & """ 2>&1", 0, True
