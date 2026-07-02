!include LogicLib.nsh
!include nsDialogs.nsh

!ifndef BUILD_UNINSTALLER
Var StartWithWindowsCheckbox
Var StartWithWindowsState

!macro customPageAfterChangeDir
  Page custom RapsheetStartupPage RapsheetStartupPageLeave
!macroend

Function RapsheetStartupPage
  nsDialogs::Create 1018
  Pop $0

  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 24u "Startup"
  Pop $0
  ${NSD_CreateCheckbox} 0 30u 100% 14u "Start Rapsheet Vault with Windows"
  Pop $StartWithWindowsCheckbox
  ${NSD_Check} $StartWithWindowsCheckbox
  ${NSD_CreateLabel} 0 52u 100% 28u "Rapsheet will start hidden in the notification area."
  Pop $0

  nsDialogs::Show
FunctionEnd

Function RapsheetStartupPageLeave
  ${NSD_GetState} $StartWithWindowsCheckbox $StartWithWindowsState
FunctionEnd

!macro customInstall
  ${If} $StartWithWindowsState == ${BST_CHECKED}
    CreateShortCut "$SMSTARTUP\Rapsheet Vault.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "--hidden" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0
  ${Else}
    Delete "$SMSTARTUP\Rapsheet Vault.lnk"
  ${EndIf}
!macroend
!endif

!macro customUnInstall
  Delete "$SMSTARTUP\Rapsheet Vault.lnk"
  Delete "$SMSTARTUP\Rapsheet.lnk"
  RMDir /r "$APPDATA\Rapsheet Vault"
  RMDir /r "$LOCALAPPDATA\Rapsheet Vault"
  RMDir /r "$APPDATA\Rapsheet"
  RMDir /r "$LOCALAPPDATA\Rapsheet"
!macroend
