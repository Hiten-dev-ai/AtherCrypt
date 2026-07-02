Set WshShell = CreateObject("WScript.Shell")
strCurrentDirectory = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
strBatchPath = strCurrentDirectory & "\start_rapsheet.bat"
strMode = ""
If WScript.Arguments.Count > 0 Then
  strMode = " " & WScript.Arguments(0)
End If
WshShell.Run """" & strBatchPath & """" & strMode, 0, False
