Unicode true
Name "OpenBot Windows 9.0.3"
OutFile "..\release\OpenBot-Windows-9.0.3-x64-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\OpenBot-Windows"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 16
VIProductVersion "9.0.3.0"
VIAddVersionKey "ProductName" "OpenBot Windows"
VIAddVersionKey "FileDescription" "OpenBot Windows 9.0.3 Installer"
VIAddVersionKey "FileVersion" "9.0.3"
VIAddVersionKey "ProductVersion" "9.0.3"

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"

!define MUI_ICON "..\payload\app\build\icon.ico"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
    ${IfNot} ${RunningX64}
        MessageBox MB_ICONSTOP "OpenBot requires 64-bit Windows."
        Abort
    ${EndIf}
FunctionEnd

Section "OpenBot" SETUP
    IfFileExists "$INSTDIR\*.*" 0 install
    MessageBox MB_ICONSTOP "Choose a new installation folder. The selected folder already exists." /SD IDOK
    Abort
    install:
    SetOutPath "$INSTDIR"
    File /r "..\payload\*.*"
    WriteUninstaller "$INSTDIR\Uninstall.exe"
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "/NOINTEGRATION" $1
    IfErrors 0 done
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenBotWindowsBackup" "DisplayName" "OpenBot Windows 9.0.3"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenBotWindowsBackup" "DisplayVersion" "9.0.3"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenBotWindowsBackup" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenBotWindowsBackup" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
    CreateShortcut "$SMPROGRAMS\OpenBot Windows.lnk" "$INSTDIR\OpenBot.exe"
    done:
SectionEnd

Section "Uninstall"
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenBotWindowsBackup" "InstallLocation"
    ${If} $0 == $INSTDIR
        Delete "$SMPROGRAMS\OpenBot Windows.lnk"
        DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenBotWindowsBackup"
    ${EndIf}
    !include "remove-program-files.nsh"
    RMDir "$INSTDIR"
SectionEnd
