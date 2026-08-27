!include LogicLib.nsh

!ifndef BUILD_UNINSTALLER
!macro customInstall
!macroend
!endif

!macro customUnInstall
  Delete "$SMSTARTUP\Rapsheet.lnk"
  RMDir /r "$APPDATA\Rapsheet"
  RMDir /r "$LOCALAPPDATA\Rapsheet"
!macroend
