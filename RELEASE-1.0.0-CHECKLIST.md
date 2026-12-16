# PocketFiles 1.0.0 — Release Acceptance Checklist

This checklist separates automated checks completed in the development environment from the Windows/browser checks that require a real Windows 10/11 x64 machine.

## Automated checks completed

- [x] Node.js regression suite: 122 tests passed, 0 failed.
- [x] JavaScript syntax checked for project `.js` files.
- [x] `manifest.json` and `package.json` parsed successfully.
- [x] Release version aligned across extension manifest, package metadata, side-panel badge, installer banner, and Native Messaging handshake.
- [x] Relative Markdown links in the main project documentation checked.
- [x] ZIP archive integrity checked after packaging.

## Windows acceptance checks

Run these checks on Windows 10 or Windows 11 (x64), using the same browser/profile where PocketFiles is loaded.

### Install and connect

- [ ] Load the unpacked extension from the project root.
- [ ] Install the native host with `Start.bat` and the exact extension ID.
- [ ] Confirm the generated Native Messaging manifest points to an existing executable under `native-host/windows/publish/releases/`.
- [ ] Reload the extension and confirm the native handshake succeeds.
- [ ] Open the native folder picker and register a disposable test folder.
- [ ] Restart the browser and confirm the active approved root is restored.

### Windows native mode

- [ ] Browse folders and parent paths; verify the approved root cannot be escaped.
- [ ] Scroll through a directory with more than one page of entries; verify entries are not duplicated and scrolling does not restart at page one.
- [ ] Refresh a directory and verify the listing is rebuilt.
- [ ] Search a known indexed filename in **Names** mode.
- [ ] Search a distinctive name in an unindexed test folder and confirm the live filename fallback is reported accurately.
- [ ] Search known indexed text content in **Names + content** mode.
- [ ] Confirm content search does not claim to search unindexed content.
- [ ] Open Properties and compare metadata with Windows.
- [ ] Preview a supported image, PDF, and text file.
- [ ] Open a file in its Windows default application.
- [ ] Run only a harmless, trusted executable/command script in the supported allowlist and confirm the confirmation dialog appears.
- [ ] Reveal an item in File Explorer.
- [ ] Copy from PocketFiles and paste into File Explorer.
- [ ] Copy from File Explorer and paste into PocketFiles.
- [ ] Create a folder, rename an item, move an item, and send a disposable item to the Recycle Bin.
- [ ] Create a ZIP and extract it into a new folder.
- [ ] Drop a small file into the current directory and verify it is written successfully.
- [ ] Confirm conflicting names do not get silently overwritten.

### Browser folder mode and migration

- [ ] Select **Use browser picker** and grant access to a test folder.
- [ ] Confirm normal browsing discovers the current directory's immediate children.
- [ ] Confirm **Discover** searches previously discovered paths.
- [ ] Confirm **Entire folder** discovers nested folders, can be cancelled, and keeps successfully discovered entries.
- [ ] Confirm browser previews, downloads, ZIP creation, and ZIP extraction work for supported files.
- [ ] Verify existing IndexedDB handles and catalogue data remain after schema v5 migration.
- [ ] Switch back to Windows mode and confirm browser catalogue data is not cleared or consulted by native browsing.

### Installer recovery

- [ ] Run `Start.bat` again while the browser extension is open; confirm the new build publishes to a new release directory without trying to overwrite the running executable.
- [ ] Test an intentionally invalid extension ID and confirm installation stops before changing the registration.
- [ ] Confirm a failed publish leaves the previous registered host usable.
- [ ] Run the uninstaller for the selected browser and confirm only the Native Messaging registration is removed.

## Verification boundary

The Node.js tests exercise JavaScript behavior and source-level contracts. They do not compile the Windows C# host, execute PowerShell, make real Native Messaging connections, or interact with the Windows clipboard, Explorer, Recycle Bin, Windows Search service, or file dialogs. Mark this checklist only after testing those behaviors on Windows.
