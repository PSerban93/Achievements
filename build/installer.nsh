# electron-builder inserts this hook after its process macros are defined and
# before the installer/uninstaller sections expand them.
!macro customHeader
  !include "${BUILD_RESOURCES_DIR}\installer-process-close.nsh"
!macroend

# Older application versions launch updates with --updated but without /S.
# Preserve the ordinary wizard for a manual installation or reinstall.
!macro customInit
  ${if} ${isUpdated}
    SetSilent silent
  ${endif}
!macroend

# New updater calls use --force-run and are relaunched by electron-builder.
# Provide the same relaunch for updates initiated by older application versions.
!macro customInstall
  ${if} ${isUpdated}
  ${andIf} ${Silent}
  ${andIfNot} ${isForceRun}
    HideWindow
    # StartApp declares a global variable and the builder already expands it.
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "--updated"
  ${endif}
!macroend
