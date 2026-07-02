Set WshShell = CreateObject("WScript.Shell")
strCurrentDirectory = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
strBatchPath = strCurrentDirectory & "\run_rapsheet.bat"
WshShell.Run """" & strBatchPath & """", 0, False
