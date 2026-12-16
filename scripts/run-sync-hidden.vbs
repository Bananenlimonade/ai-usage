Option Explicit

Dim fso, shell, scriptDir, projectDir, syncScript, nodeExe, programFilesNode, cmd

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
projectDir = fso.GetParentFolderName(scriptDir)
syncScript = fso.BuildPath(projectDir, "src\sync.js")

programFilesNode = "C:\Program Files\nodejs\node.exe"
If fso.FileExists(programFilesNode) Then
  nodeExe = programFilesNode
Else
  nodeExe = "node.exe"
End If

shell.CurrentDirectory = projectDir
cmd = """" & nodeExe & """ """ & syncScript & """ --quiet"
shell.Run cmd, 0, False
