Option Explicit

Dim fso, shell, scriptDir, projectDir, launchScript, nodeExe, programFilesNode, cmd

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
projectDir = fso.GetParentFolderName(scriptDir)
launchScript = fso.BuildPath(projectDir, "scripts\launch-dashboard.mjs")

programFilesNode = "C:\Program Files\nodejs\node.exe"
If fso.FileExists(programFilesNode) Then
  nodeExe = programFilesNode
Else
  nodeExe = "node.exe"
End If

shell.CurrentDirectory = projectDir
cmd = """" & nodeExe & """ """ & launchScript & """"
shell.Run cmd, 0, False
