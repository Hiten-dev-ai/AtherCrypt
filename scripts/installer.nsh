!include LogicLib.nsh

!ifndef BUILD_UNINSTALLER
!macro customInstall
!macroend
!endif

!macro customUnInstall
  Delete "$SMSTARTUP\Rapsheet.lnk"
  Delete "$SMSTARTUP\AtherCrypt.lnk"
!macroend
