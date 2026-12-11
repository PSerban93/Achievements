# Installer process close

The installed electron-builder 26.18.0 template omits the force flag in its
all-users `taskkill` fallback, used when its PowerShell availability check fails.
For Electron windows using close-to-tray, the normal close signal can succeed
without ending the process; repeating that signal does not force termination.

`nsis.include` explicitly loads `build/installer.nsh`. Its `customHeader` hook
replaces only `KILL_PROCESS` through `installer-process-close.nsh`, after the
upstream macros are defined and before installer/uninstaller sections expand.
The all-users fallback uses the absolute system `taskkill.exe` path and honors
`/F` only on the forced attempt. PowerShell/current-user command selection,
process detection, consent dialogs, retry/wait intervals and Retry/Cancel remain
upstream behavior. The replacement also consumes the `nsExec` exit status before
restoring its saved register, keeping the NSIS stack balanced.

Force termination can interrupt pending recording/file work. The override does
not add an application shutdown IPC protocol or extend recording drain time.
It repairs the demonstrated fallback failure; it cannot remove file locks from
other processes or guarantee that every installer Retry report has this cause.

The hook checks that the upstream macro exists at compile time. Review the
override when upgrading electron-builder; do not patch `node_modules` manually.
See the official [custom NSIS script documentation](https://www.electron.build/nsis/).

## Maintenance

Build scripts retain the required artifact and signature checks.

When upgrading electron-builder, inspect its `KILL_PROCESS` macro and review this
override. Validate normal close, close-to-tray, current-user/all-users fallback,
PowerShell availability, Retry/Cancel and the uninstaller compilation context.
Also verify NSIS register/stack preservation. If upstream fixes the defect,
remove or adapt the override instead of preserving an obsolete workaround.
