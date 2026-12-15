# Setup guide

PocketFiles is a Chromium Manifest V3 extension. On Windows, Phase 1 adds an optional native host for direct folder browsing. The original browser File System Access mode remains as a fallback.

## 1. Load the extension

1. Extract the project folder and keep it in a location you control.
2. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
3. Enable **Developer mode**.
4. Select **Load unpacked** and choose the project root — the folder containing `manifest.json`, `sidepanel.html`, and `background.js`.
5. Pin PocketFiles if desired, then open it from the toolbar.

## 2. Install the Windows Native Host (Phase 1)

The native host lets PocketFiles ask Windows for live directory listings. It is a separate application and must be installed once per browser profile/extension ID.

Requirements: Windows 10 or 11 (x64), Chrome or Edge, and the .NET 10 SDK on the machine used to build the host.

1. Open `chrome://extensions` or `edge://extensions` and copy the 32-character PocketFiles extension ID.
2. Open PowerShell in the project's `native-host/windows/` directory.
3. Run the installer for the browser where PocketFiles is loaded:

   ```powershell
   Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
   .\Install-NativeHost.ps1 -ExtensionId YOUR_32_CHARACTER_EXTENSION_ID -Browser Chrome
   ```

   Replace `Chrome` with `Edge` for Microsoft Edge.
4. Return to the extensions page and select **Reload** for PocketFiles.
5. Open PocketFiles and select **Connect folder**. The native Windows folder picker appears. Choose the folder to register it.

The installer builds a self-contained `win-x64` executable, writes the Native Messaging manifest, and registers the host in the current Windows user's registry hive. Administrator privileges are not required. The approved root list is stored at `%LOCALAPPDATA%\PocketFiles\native-roots.json`.

PocketFiles remembers the last active root ID in extension-local storage and reconnects it when the host is available. Select **Change folder** to choose another directory. The host retains registered roots until they are removed or the local root file is deleted.

### What Phase 1 supports

Native Windows mode provides the connection handshake, capability detection, native folder picker, root registration, and live immediate-child directory listings. PocketFiles requests another 100 entries as you scroll. It does not recursively scan folders or build its own IndexedDB catalogue in this mode.

Windows Search, filename/content search, file preview/open, download, native file copy, file writes, drag-and-drop, ZIP operations, and recent/favorites browsing are not part of Phase 1. Search and file-operation controls are unavailable while native mode is active. Those capabilities remain available in browser mode where supported.

### Uninstall the Windows host

Run this in PowerShell from `native-host/windows/`:

```powershell
.\Uninstall-NativeHost.ps1 -Browser Chrome
```

Use `-Browser Edge` for Edge. The script removes the browser's Native Messaging registration but leaves the native executable and approved-root data in place. To remove saved roots as well, delete `%LOCALAPPDATA%\PocketFiles` manually.

## 3. Use browser folder mode (fallback)

When the native host is not installed or cannot connect, **Connect folder** falls back to the browser's File System Access picker. Choose a folder and grant access when prompted. This mode stores a directory handle and discovered metadata in IndexedDB and retains the existing search, preview, ZIP, and other browser-supported workflows.

The browser may request permission again after a restart. Select **Reconnect folder** to grant access to the previously saved browser folder. If its handle is no longer valid, select **Change folder**.

## 4. Browse and select in browser mode

The search-scope button cycles between **Discover** and **Entire folder**. Discover searches paths already present in the local index. Entire folder explicitly traverses nested directories before searching. Normal browsing discovers only the currently opened directory's immediate children.

The browser-mode list loads the first 100 entries and fetches further pages as you scroll. Click a folder to open it or a file to preview it. Use checkboxes for multi-selection. Supported browser-mode actions include saving files and creating or extracting supported ZIP archives.

## Troubleshooting

- **Windows host unavailable:** confirm the installer used the exact current extension ID and the same browser in which PocketFiles is installed. Reload the extension after installing.
- **Extension ID changed:** rerun `Install-NativeHost.ps1` with the new ID.
- **Native host build fails:** install the .NET 10 SDK, open a new PowerShell window, and rerun the installer.
- **A registered folder is unavailable:** the drive may be disconnected, the folder may have moved, or Windows may deny access. Choose the folder again.
- **A child folder will not open:** Phase 1 deliberately does not follow symbolic links, junctions, or other reparse-point directories.
- **Browser folder permission is needed:** select **Reconnect folder** and grant browser permission again.
- **A browser-mode file changed outside PocketFiles:** select **Refresh** to rescan the current directory surface.
- **ZIP extraction fails:** the built-in reader supports Store and Deflate entries. Encrypted archives and ZIP64 are not supported.

For security details, see [security.md](security.md). For host-specific setup notes, see [`native-host/windows/README.md`](native-host/windows/README.md).
