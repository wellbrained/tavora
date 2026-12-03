; Uninstalling Tavora takes its "Start with Windows" entry out of Windows' startup list (src/main/start-with-windows.ts,
; ENTRY_NAME). An update runs the old version's uninstaller too; that keeps the entry, so the setting survives updates.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Tavora"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Tavora"
  ${endIf}
!macroend
