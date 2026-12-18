Option Explicit

Dim fso, shell, scriptDir, projectDir, trayScript, cmd

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
projectDir = fso.GetParentFolderName(scriptDir)
trayScript = fso.BuildPath(projectDir, "scripts\tray-icon.ps1")

shell.CurrentDirectory = projectDir
cmd = "powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & trayScript & """"
shell.Run cmd, 0, False
