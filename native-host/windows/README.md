# PocketFiles Windows Native Host (Phase 1)

This host connects the PocketFiles Chromium extension to Windows filesystem directory listing. It is a separate native component; loading the extension alone does not install it.

## Requirements

- Windows 10 or Windows 11 (x64).
- Chrome or Microsoft Edge with PocketFiles loaded as an unpacked extension.
- .NET 10 SDK on the machine used to install/build the host.
- The exact PocketFiles extension ID from `chrome://extensions` or `edge://extensions`.

The installer publishes a self-contained `win-x64` host executable. End users do not need a separate .NET runtime after installation, but the .NET SDK is needed to build it from this source package.

## Install

1. Load PocketFiles as an unpacked extension and open the browser's extensions page.
2. Copy the 32-character extension ID shown on the PocketFiles card.
3. Open PowerShell in this `native-host/windows/` directory.
4. Run the command for your browser:

   ```powershell
   Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
   .\Install-NativeHost.ps1 -ExtensionId YOUR_32_CHARACTER_EXTENSION_ID -Browser Chrome
   ```

   Use `-Browser Edge` when PocketFiles is installed in Edge.
5. When the script reports that the host is installed, return to the extensions page and select **Reload** for PocketFiles.
6. Open PocketFiles and select **Connect folder**. The native Windows folder picker opens. Select a folder to register it with PocketFiles.

The installer builds `PocketFiles.NativeHost.exe`, creates the Native Messaging host manifest, and registers it in the current Windows user's registry hive. It does not require administrator privileges.

## What Phase 1 provides

- Native Messaging request/response framing (4-byte little-endian message lengths and JSON payloads).
- Protocol handshake and capability detection.
- Native Windows folder picker.
- Persistent, per-user approved-root registration.
- Root listing and removal operations in the host protocol.
- Live, immediate-child directory listing with paging, name, type, file size, modified time, and reparse-point metadata.
- Root-relative path validation. Traversal outside an approved root is rejected; child symbolic links, junctions, and other reparse-point directories are not followed.

Registered roots are stored in `%LOCALAPPDATA%\PocketFiles\native-roots.json`. PocketFiles remembers the last active root ID in extension-local storage and reconnects it when the host is available.

Native Windows mode does not create or consult PocketFiles' IndexedDB file catalogue. It asks Windows for the current directory's entries as the user navigates. The extension currently pages 100 entries at a time; the native host accepts page sizes up to 250.

## Phase 1 limitations

Windows Search integration, filename/content search, file preview/open, file read/write, copy/paste, ZIP operations, and recent/favorites cross-directory retrieval are not part of this phase. Those controls are disabled or unavailable while native Windows browsing is active. The existing browser File System Access implementation remains available as a fallback when the native host is not installed.

## Uninstall

Run from this directory:

```powershell
.\Uninstall-NativeHost.ps1 -Browser Chrome
```

Use `-Browser Edge` for Edge. This removes the Native Messaging registration but deliberately leaves the approved-root list and published files in place. Remove `%LOCALAPPDATA%\PocketFiles` manually only when you also want to delete the saved roots.

## Troubleshooting

- **Host unavailable:** confirm you used the right browser, the matching extension ID, and reloaded PocketFiles after installation.
- **Extension ID changed:** rerun the installer with the current ID.
- **Build fails:** install the .NET 10 SDK, open a new PowerShell window, and rerun the installer.
- **Folder unavailable:** the drive may be disconnected, the folder may have moved, or Windows may deny access. Choose it again from PocketFiles.
- **A linked directory will not open:** Phase 1 deliberately blocks navigation through child symbolic links, junctions, and other reparse points to keep native access inside the approved root.

The host communicates only over Chromium Native Messaging and does not make network requests.
