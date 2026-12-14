; ===========================================================================
; 三角洲行动动画编辑器 —— NSIS 安装器定制(build/installer.nsh)
;
; 由 package.json 的 nsis.include 引入。electron-builder 会把这个文件插在
; installer.nsi 之前,所以这里只能直接用命令行 -D 传入的宏(APP_GUID、
; UNINSTALL_APP_KEY、APP_FILENAME、PRODUCT_FILENAME、SHORTCUT_NAME、APP_ID…);
; common.nsh / multiUser.nsh 里的别名(INSTALL_REGISTRY_KEY 等)此时还没定义。
;
; 这个文件负责三件事:
;   1) 自动识别已安装的旧版本 —— 安装标记键 Software\<GUID>、卸载项、默认安装目录,
;      三路都查;找到就把目录页预填到旧位置,由 electron-builder 的
;      uninstallOldVersion 先静默卸载旧版再覆盖安装(用户数据保留)。
;   2) 「安装选项」页 —— 桌面 / 开始菜单快捷方式可勾选,默认沿用上次安装时的状态
;      (旧版没建快捷方式 = 用户删过,默认就不再建)。
;   3) 快捷方式的创建与卸载清理 —— 所以 package.json 里
;      createDesktopShortcut / createStartMenuShortcut 都是 false,
;      否则 electron-builder 会在选项页之前无条件建好,勾选框就没有意义了。
; ===========================================================================

!include "LogicLib.nsh"
!include "x64.nsh"
!include "nsDialogs.nsh"

!ifndef DFAE_INSTALLER_NSH
!define DFAE_INSTALLER_NSH

; electron-builder 会把命令开关(updated / keep-shortcuts …)生成成 LogicLib 测试宏。
; 单独编译本文件做自检时没有那一层,这里补一份"一律不成立"的兜底,免得
; ${isUpdated} / ${isKeepShortcuts} 在别的语境下变成坏宏。
!ifndef isUpdated
  !macro _isUpdated _a _b _t _f
    Goto '${_f}'
  !macroend
  !define isUpdated '"" isUpdated ""'
!endif
!ifndef isKeepShortcuts
  !macro _isKeepShortcuts _a _b _t _f
    Goto '${_f}'
  !macroend
  !define isKeepShortcuts '"" isKeepShortcuts ""'
!endif

; 卸载项键名:electron-builder 的 UNINSTALL_REGISTRY_KEY;它的别名在 multiUser.nsh 里,
; 这个文件更早展开,所以只能用 -D 传入的 UNINSTALL_APP_KEY 自己拼。
!define DFAE_UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}"
; 安装标记键:electron-builder 写 InstallLocation / KeepShortcuts / ShortcutName 的地方
!define DFAE_INSTALL_KEY "Software\${APP_GUID}"

; 除了卸载段,下面全是安装器专用的函数/宏。卸载脚本里不引用它们,
; 不裹起来 makensis 会按 -WX 把「install function not referenced」当错误。
!ifndef BUILD_UNINSTALLER

Var /GLOBAL dfaePrevFound      ; 1 = 找到旧版本
Var /GLOBAL dfaePrevDir        ; 旧版本安装目录
Var /GLOBAL dfaePrevVersion    ; 旧版本号(可能为空)
Var /GLOBAL dfaePrevMachine    ; 1 = 属于「所有用户」安装
Var /GLOBAL dfaeDeskPresent    ; 快照:安装前桌面快捷方式是否存在
Var /GLOBAL dfaeMenuPresent    ; 快照:安装前开始菜单快捷方式是否存在
Var /GLOBAL dfaeDeskShortcut   ; 本次是否创建桌面快捷方式
Var /GLOBAL dfaeMenuShortcut   ; 本次是否创建开始菜单快捷方式
Var /GLOBAL dfaeShortcutDone   ; 默认值是否已经算过
Var /GLOBAL dfaeDlg
Var /GLOBAL dfaeDeskCheck
Var /GLOBAL dfaeMenuCheck
Var /GLOBAL dfaeInfo
Var /GLOBAL dfaeLnk

/* --------------------------------------------------------------------------
 * 快捷方式路径
 * ------------------------------------------------------------------------ */

Function dfaeDesktopLink
  StrCpy $dfaeLnk "$DESKTOP\${SHORTCUT_NAME}.lnk"
FunctionEnd

Function dfaeStartMenuLink
  !ifdef MENU_FILENAME
    StrCpy $dfaeLnk "$SMPROGRAMS\${MENU_FILENAME}\${SHORTCUT_NAME}.lnk"
  !else
    StrCpy $dfaeLnk "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
  !endif
FunctionEnd

/* 安装前先记下两个快捷方式在不在:旧版没建 = 用户删过,这次默认不再建。 */
Function dfaeSnapshotShortcuts
  StrCpy $dfaeDeskPresent "0"
  StrCpy $dfaeMenuPresent "0"

  Call dfaeDesktopLink
  ${If} ${FileExists} "$dfaeLnk"
    StrCpy $dfaeDeskPresent "1"
  ${EndIf}

  Call dfaeStartMenuLink
  ${If} ${FileExists} "$dfaeLnk"
    StrCpy $dfaeMenuPresent "1"
  ${EndIf}
  !ifdef MENU_FILENAME
    ${If} ${FileExists} "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
      StrCpy $dfaeMenuPresent "1"
    ${EndIf}
  !endif
FunctionEnd

/* 勾选框默认值。只算一次:页面创建时算,静默安装时在 customInstall 里补算。 */
Function dfaeInitShortcutDefaults
  ${If} $dfaeShortcutDone == "1"
    Return
  ${EndIf}
  StrCpy $dfaeShortcutDone "1"
  StrCpy $dfaeDeskShortcut "1"
  StrCpy $dfaeMenuShortcut "1"

  ${If} $dfaePrevFound == "1"
    ${If} $dfaeDeskPresent != "1"
      StrCpy $dfaeDeskShortcut "0"
    ${EndIf}
    ${If} $dfaeMenuPresent != "1"
      StrCpy $dfaeMenuShortcut "0"
    ${EndIf}
  ${EndIf}
FunctionEnd

/* 按当前勾选状态建 / 删快捷方式。图标与 AppUserModelID 都指向安装后的 exe,
 * 这样任务栏分组、固定到任务栏、开始菜单搜索都认得出来。 */
!macro dfaeApplyShortcuts
  Call dfaeDesktopLink
  ${If} $dfaeDeskShortcut == "1"
    CreateShortCut "$dfaeLnk" "$INSTDIR\${PRODUCT_FILENAME}.exe" "" "$INSTDIR\${PRODUCT_FILENAME}.exe" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "$dfaeLnk" "${APP_ID}"
  ${Else}
    Delete "$dfaeLnk"
  ${EndIf}

  Call dfaeStartMenuLink
  ${If} $dfaeMenuShortcut == "1"
    !ifdef MENU_FILENAME
      CreateDirectory "$SMPROGRAMS\${MENU_FILENAME}"
    !endif
    CreateShortCut "$dfaeLnk" "$INSTDIR\${PRODUCT_FILENAME}.exe" "" "$INSTDIR\${PRODUCT_FILENAME}.exe" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "$dfaeLnk" "${APP_ID}"
  ${Else}
    Delete "$dfaeLnk"
    !ifdef MENU_FILENAME
      Delete "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
    !endif
  ${EndIf}

  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
!macroend

/* --------------------------------------------------------------------------
 * 识别已安装的旧版本
 *   $R0 = 目录,$R1 = 版本号
 * ------------------------------------------------------------------------ */

Function dfaeRecordPrev
  StrCpy $dfaePrevDir "$R0"
  StrCpy $dfaePrevVersion "$R1"
  StrCpy $dfaePrevFound "1"
FunctionEnd

/* 当前注册表视图下的 HKCU 安装标记 + 卸载项 */
Function dfaeCheckHKCU
  ${If} $dfaePrevFound == "1"
    Return
  ${EndIf}

  ReadRegStr $R0 HKCU "${DFAE_INSTALL_KEY}" "InstallLocation"
  ${If} $R0 != ""
  ${AndIf} ${FileExists} "$R0\${PRODUCT_FILENAME}.exe"
    ReadRegStr $R1 HKCU "${DFAE_UNINSTALL_KEY}" "DisplayVersion"
    StrCpy $dfaePrevMachine "0"
    Call dfaeRecordPrev
    Return
  ${EndIf}

  ReadRegStr $R0 HKCU "${DFAE_UNINSTALL_KEY}" "InstallLocation"
  ${If} $R0 != ""
  ${AndIf} ${FileExists} "$R0\${PRODUCT_FILENAME}.exe"
    ReadRegStr $R1 HKCU "${DFAE_UNINSTALL_KEY}" "DisplayVersion"
    StrCpy $dfaePrevMachine "0"
    Call dfaeRecordPrev
  ${EndIf}
FunctionEnd

/* 当前注册表视图下的 HKLM 安装标记 + 卸载项(64/32 位视图由调用方切换) */
Function dfaeCheckHKLM
  ${If} $dfaePrevFound == "1"
    Return
  ${EndIf}

  ReadRegStr $R0 HKLM "${DFAE_INSTALL_KEY}" "InstallLocation"
  ${If} $R0 != ""
  ${AndIf} ${FileExists} "$R0\${PRODUCT_FILENAME}.exe"
    ReadRegStr $R1 HKLM "${DFAE_UNINSTALL_KEY}" "DisplayVersion"
    StrCpy $dfaePrevMachine "1"
    Call dfaeRecordPrev
    Return
  ${EndIf}

  ReadRegStr $R0 HKLM "${DFAE_UNINSTALL_KEY}" "InstallLocation"
  ${If} $R0 != ""
  ${AndIf} ${FileExists} "$R0\${PRODUCT_FILENAME}.exe"
    ReadRegStr $R1 HKLM "${DFAE_UNINSTALL_KEY}" "DisplayVersion"
    StrCpy $dfaePrevMachine "1"
    Call dfaeRecordPrev
  ${EndIf}
FunctionEnd

/* 卸载项兜底扫描:appId 变过、键名对不上时,按「InstallLocation 里躺着本应用的 exe」认领。
 * 只读不写;上限 800 条,防止异常注册表把安装器拖住。 */
Function dfaeScanHKCUUninstall
  ${If} $dfaePrevFound == "1"
    Return
  ${EndIf}
  StrCpy $R2 0
  dfae_scan_hkcu_loop:
    EnumRegKey $R4 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall" $R2
    StrCmp $R4 "" dfae_scan_hkcu_done
    IntOp $R2 $R2 + 1
    IntCmp $R2 800 dfae_scan_hkcu_done
    ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$R4" "InstallLocation"
    ${If} $R0 != ""
    ${AndIf} ${FileExists} "$R0\${PRODUCT_FILENAME}.exe"
      ReadRegStr $R1 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$R4" "DisplayVersion"
      StrCpy $dfaePrevMachine "0"
      Call dfaeRecordPrev
      Goto dfae_scan_hkcu_done
    ${EndIf}
    Goto dfae_scan_hkcu_loop
  dfae_scan_hkcu_done:
FunctionEnd

Function dfaeScanHKLMUninstall
  ${If} $dfaePrevFound == "1"
    Return
  ${EndIf}
  StrCpy $R2 0
  dfae_scan_hklm_loop:
    EnumRegKey $R4 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall" $R2
    StrCmp $R4 "" dfae_scan_hklm_done
    IntOp $R2 $R2 + 1
    IntCmp $R2 800 dfae_scan_hklm_done
    ReadRegStr $R0 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\$R4" "InstallLocation"
    ${If} $R0 != ""
    ${AndIf} ${FileExists} "$R0\${PRODUCT_FILENAME}.exe"
      ReadRegStr $R1 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\$R4" "DisplayVersion"
      StrCpy $dfaePrevMachine "1"
      Call dfaeRecordPrev
      Goto dfae_scan_hklm_done
    ${EndIf}
    Goto dfae_scan_hklm_loop
  dfae_scan_hklm_done:
FunctionEnd

/* 注册表全都没命中时,看看默认安装位置(用户目录 / Program Files)。 */
Function dfaeCheckDefaultDirs
  StrCpy $R1 ""

  StrCpy $R0 "$LOCALAPPDATA\Programs\${APP_FILENAME}"
  ${If} ${FileExists} "$R0\${PRODUCT_FILENAME}.exe"
    StrCpy $dfaePrevMachine "0"
    Call dfaeRecordPrev
    Return
  ${EndIf}

  !ifdef APP_PRODUCT_FILENAME
    StrCpy $R0 "$LOCALAPPDATA\Programs\${APP_PRODUCT_FILENAME}"
    ${If} ${FileExists} "$R0\${PRODUCT_FILENAME}.exe"
      StrCpy $dfaePrevMachine "0"
      Call dfaeRecordPrev
      Return
    ${EndIf}
  !endif

  StrCpy $R0 "$PROGRAMFILES\${APP_FILENAME}"
  ${If} ${FileExists} "$R0\${PRODUCT_FILENAME}.exe"
    StrCpy $dfaePrevMachine "1"
    Call dfaeRecordPrev
    Return
  ${EndIf}

  ${If} ${RunningX64}
    StrCpy $R0 "$PROGRAMFILES64\${APP_FILENAME}"
    ${If} ${FileExists} "$R0\${PRODUCT_FILENAME}.exe"
      StrCpy $dfaePrevMachine "1"
      Call dfaeRecordPrev
    ${EndIf}
  ${EndIf}
FunctionEnd

Function dfaeDetectExisting
  StrCpy $dfaePrevFound "0"
  StrCpy $dfaePrevDir ""
  StrCpy $dfaePrevVersion ""
  StrCpy $dfaePrevMachine "0"

  Call dfaeCheckHKCU
  Call dfaeScanHKCUUninstall

  ${If} ${RunningX64}
    SetRegView 64
  ${EndIf}
  Call dfaeCheckHKLM
  Call dfaeScanHKLMUninstall

  ${If} ${RunningX64}
    SetRegView 32
    Call dfaeCheckHKLM
    Call dfaeScanHKLMUninstall
    SetRegView 64
  ${EndIf}

  ${If} $dfaePrevFound != "1"
    Call dfaeCheckDefaultDirs
  ${EndIf}
FunctionEnd

/* --------------------------------------------------------------------------
 * electron-builder 钩子
 * ------------------------------------------------------------------------ */

; .onInit 末尾(initMultiUser 之后):识别旧版本、把 $INSTDIR 指回旧位置
!macro customInit
  Call dfaeDetectExisting
  Call dfaeSnapshotShortcuts

  ${If} $dfaePrevFound == "1"
    ${If} $dfaePrevMachine == "1"
      ${If} $installMode == "all"
        StrCpy $INSTDIR "$dfaePrevDir"
      ${EndIf}
    ${Else}
      ${If} $installMode != "all"
        StrCpy $INSTDIR "$dfaePrevDir"
      ${EndIf}
    ${EndIf}
    DetailPrint "检测到已安装版本 $dfaePrevVersion:$dfaePrevDir(将覆盖安装)"
  ${Else}
    DetailPrint "未检测到已安装的旧版本"
  ${EndIf}
!macroend

; 目录页之后、安装之前:安装选项页
!macro customPageAfterChangeDir
  Function dfaeOptionsPageCreate
    ${If} ${Silent}
      Abort
    ${EndIf}
    ${If} ${isUpdated}
      Abort
    ${EndIf}

    Call dfaeInitShortcutDefaults
    !insertmacro MUI_HEADER_TEXT "安装选项" "确认安装位置与要创建的快捷方式"

    nsDialogs::Create 1018
    Pop $dfaeDlg
    ${If} $dfaeDlg == error
      Abort
    ${EndIf}

    ${If} $dfaePrevFound == "1"
      StrCpy $dfaeInfo "已检测到旧版本"
      ${If} $dfaePrevVersion != ""
        StrCpy $dfaeInfo "$dfaeInfo v$dfaePrevVersion"
      ${EndIf}
      StrCpy $dfaeInfo "$dfaeInfo:$\r$\n$dfaePrevDir$\r$\n$\r$\n继续安装会先静默卸载旧版本,再覆盖安装到:$\r$\n$INSTDIR$\r$\n用户数据、下载记录与导出设置都会保留。"
    ${Else}
      StrCpy $dfaeInfo "未检测到已安装的旧版本,将全新安装到:$\r$\n$INSTDIR"
    ${EndIf}

    ${NSD_CreateLabel} 0u 0u 300u 62u "$dfaeInfo"
    Pop $0

    ${NSD_CreateCheckBox} 0u 68u 300u 12u "创建桌面快捷方式"
    Pop $dfaeDeskCheck
    ${If} $dfaeDeskShortcut == "1"
      ${NSD_Check} $dfaeDeskCheck
    ${EndIf}

    ${NSD_CreateCheckBox} 0u 84u 300u 12u "在开始菜单创建快捷方式"
    Pop $dfaeMenuCheck
    ${If} $dfaeMenuShortcut == "1"
      ${NSD_Check} $dfaeMenuCheck
    ${EndIf}

    ${NSD_CreateLabel} 0u 104u 300u 24u "取消勾选会删掉同名的旧快捷方式;之后也可以在系统里手动建。"
    Pop $0

    nsDialogs::Show
  FunctionEnd

  Function dfaeOptionsPageLeave
    ${NSD_GetState} $dfaeDeskCheck $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $dfaeDeskShortcut "1"
    ${Else}
      StrCpy $dfaeDeskShortcut "0"
    ${EndIf}

    ${NSD_GetState} $dfaeMenuCheck $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $dfaeMenuShortcut "1"
    ${Else}
      StrCpy $dfaeMenuShortcut "0"
    ${EndIf}
  FunctionEnd

  Page custom dfaeOptionsPageCreate dfaeOptionsPageLeave
!macroend

; 文件落地、注册表写完之后:按勾选建快捷方式
!macro customInstall
  Call dfaeInitShortcutDefaults
  !insertmacro dfaeApplyShortcuts
!macroend

!endif ; BUILD_UNINSTALLER

; 卸载:清理本安装器建的快捷方式(带 --keep-shortcuts 的升级卸载不动它们)
; 注意:这里不调 dfae* 函数 —— 那些是安装器函数,卸载脚本里只有 un.* 前缀的才能调。
!macro customUnInstall
  ${IfNot} ${isKeepShortcuts}
    WinShell::UninstAppUserModelId "${APP_ID}"

    WinShell::UninstShortcut "$DESKTOP\${SHORTCUT_NAME}.lnk"
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"

    !ifdef MENU_FILENAME
      WinShell::UninstShortcut "$SMPROGRAMS\${MENU_FILENAME}\${SHORTCUT_NAME}.lnk"
      Delete "$SMPROGRAMS\${MENU_FILENAME}\${SHORTCUT_NAME}.lnk"
      Delete "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
      RMDir "$SMPROGRAMS\${MENU_FILENAME}"
    !else
      WinShell::UninstShortcut "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
      Delete "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
    !endif

    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ${EndIf}
!macroend

!endif ; DFAE_INSTALLER_NSH
