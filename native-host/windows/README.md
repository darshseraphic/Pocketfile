# PocketFiles Windows Native Host

The Windows native host connects PocketFiles to the local Windows filesystem and Windows Search index. It is a separate native component; loading the extension alone does not install it.

## Requirements for normal users

- Windows 10 or Windows 11 (x64).
- Chrome or Microsoft Edge.
- Internet access to download the version-matched precompiled Native Host ZIP and checksum from the PocketFiles GitHub Release.

Normal users do not need the .NET SDK, NuGet, Git, or Node.js. The host is published as a self-contained Windows x64 executable by the release workflow.

## Guided setup with Start.bat

1. Extract the PocketFiles release ZIP to a stable folder.
2. Double-click `Start.bat` and select Chrome or Edge.
3. Start.bat runs verbose prerequisite checks. A published release uses a self-contained precompiled Native Host; normal users do not need the .NET SDK, NuGet, Git, or Node.js. If the selected browser is missing, setup can offer to install it with `winget`.
4. Setup prints `chrome://extensions/` or `edge://extensions/` and asks you to confirm Developer mode. It does not open the browser automatically.
5. Confirm that the ZIP is extracted, then follow the displayed **Load unpacked** steps: enable Developer mode, click Load unpacked, select the exact PocketFiles folder containing `manifest.json`, and return to the setup terminal.
6. Press Enter in the setup terminal to continue. Then enter the Extension ID displayed on the PocketFiles extension card. Setup verifies it against the browser profile entry (Preferences or Secure Preferences) for the exact selected folder. A malformed or detected-mismatched ID is rejected and requested again. If Chromium profile metadata is unavailable, setup asks you to visually confirm the ID before continuing.
7. Setup downloads the matching precompiled host, verifies its SHA-256 checksum, requires a valid Windows-trusted Authenticode signature, and registers it for the current Windows user.
8. Manually return to the extensions page, click Reload on PocketFiles, and select **Connect folder**.

The one-time **Load unpacked** confirmation remains necessary while PocketFiles is distributed outside browser stores. The setup intentionally does not launch a browser page on your behalf; you remain in control of the browser interaction.
### Developer source build (optional)

Contributors can build from source on Windows with the .NET 10 SDK and NuGet access:

```powershell
.\Install-NativeHost.ps1 -ExtensionId YOUR_EXTENSION_ID -Browser Chrome -BuildFromSource
```

For Edge, change `-Browser Chrome` to `-Browser Edge`. The automated Windows test harness uses this source-build path.

## What the native host provides

### Native filesystem browsing

- Native Messaging request/response framing (4-byte little-endian message lengths and JSON payloads).
- Versioned protocol handshake and capability detection.
- Native Windows folder picker.
- Persistent, per-user approved-root registration, listing, and removal.
- Live immediate-child directory listing with lazy cursor-based paging, name, type, file size, modified time, and reparse-point metadata. The host keeps a bounded in-memory enumerator per active cursor instead of materializing and sorting the full directory before sending page one. Cursors expire after 15 minutes of inactivity; at most 32 sessions are retained.
- Root-relative path validation. Traversal outside an approved root is rejected; child symbolic links, junctions, and other reparse-point directories are not followed.

Native browsing does not create or consult PocketFiles' IndexedDB file catalogue. It asks Windows for the current directory's entries as the user navigates.

### Windows Search

- **Names** searches indexed filenames and item display names. Filename-like queries (for example, `project.nuget.cache`) and zero-hit queries are supplemented by an on-demand scan of the approved root.
- **Names + content** searches names plus indexed file content where Windows has a suitable property/filter handler and has indexed that content. Unindexed content cannot be discovered by the filename fallback.
- Queries use the local `SystemIndex` catalogue. `ISearchQueryHelper` converts the user's AQS-style query into Windows Search SQL; the host executes the SQL through the Windows Search OLE DB provider.
- Search is scoped recursively to the active user-approved root. It does not search the entire machine or other registered roots.
- Results are mapped to root-relative PocketFiles records with name, type, size, and modification time.
- Results are returned in pages of up to 100, with a maximum of 5,000 results per query.
- When a newer query replaces an older one, PocketFiles cancels the prior request. The native host attempts to cancel the in-flight OLE DB command as well.

Windows Search only returns results represented in its index. For filename-like and zero-hit queries, PocketFiles supplements those results with a bounded, on-demand traversal of the approved root. That fallback is limited to 500,000 entries or 30 seconds per request and marks its status as partial if either limit is reached. It skips reparse points and does not persist a second search catalogue. Content search still depends on Windows indexing options and supported file-type filters; the filename fallback cannot search inside file contents.

### Native file operations (Phase 3)

- `getMetadata` returns current file/folder metadata directly from Windows, including size, timestamps, extension, hidden/read-only flags, and a MIME hint.
- `openFile` opens a validated file or directory with its Windows shell association; `revealInExplorer` opens File Explorer at a validated directory or highlights a validated file.
- `runExecutable` launches only `.exe`, `.com`, `.scr`, `.bat`, or `.cmd` files from an approved root through the Windows Shell `open` verb. The PocketFiles UI asks for confirmation first. The request carries no arguments, custom command text, or elevation verb; Windows may independently display UAC if the target requires it. PowerShell scripts, MSI installers, shortcuts, and other types are not included in this explicit Run action.
- `copyToClipboard` publishes Win32 `CF_HDROP` file-list data in movable global memory plus the Shell `Preferred DropEffect` copy hint; a single file also gets the `FileNameW` compatibility format. A hidden clipboard-owner window is retained for the native-host lifetime, and the host reads back the published list and verifies every path before reporting success. This is the standard Windows file-drop clipboard representation consumed by File Explorer and by file-aware Chromium paste targets.
- `pasteFromClipboard` reads only the current Windows `CF_HDROP` clipboard and copies those files/folders into the current approved destination. The extension cannot pass arbitrary external source paths. Paste is copy-only (cut/move clipboard data is rejected), never overwrites, rejects reparse points/device paths and overlapping folder selections, blocks paste-into-self, and rolls back partial output on failure. Limits: 100 top-level items, 100,000 filesystem entries, and 10 GiB total copied file data. In native mode the side panel supports Ctrl+C for the current selection and Ctrl+V (or the Paste toolbar button) to import files copied from File Explorer.
- `readFileChunk` reads files in at most 480 KiB chunks, keeping base64 response messages safely below Chromium's 1 MB Native Messaging limit.
- `createZip` creates an archive in a selected destination directory, preserves root-relative paths, chooses a unique output name, and skips reparse points.
- `extractZip` creates a new unique subfolder, rejects path traversal/absolute paths, Unix symbolic links, Windows reparse-point entries, and reserved Windows device names; never overwrites existing files; and limits extraction to 20,000 entries and 1 GiB of expanded data.
- `createFolder` creates a child directory under the active approved root; `renameItem` renames one validated child item without overwriting; and `moveItems` moves up to 500 validated items to another directory under that root. Multi-item moves reject overlapping selections, prevent moving a folder into itself, and attempt rollback if a later item fails.
- `deleteItems` sends selected files/folders to the Windows Recycle Bin after PocketFiles confirms the operation. It returns per-item failures instead of silently treating partial deletion as total success.
- `beginFileWrite`, `appendFileWriteChunk`, `finishFileWrite`, and `cancelFileWrite` implement chunked file uploads for drag-and-drop. Chunks are capped at 320 KiB, each file is capped at 256 MiB, and the destination is selected from within the approved root. A temporary file is renamed into place only after all declared bytes arrive; name collisions receive a numbered name.

The extension currently previews supported images and PDFs up to 40 MB, common text formats up to 2 MB, and downloads files up to 256 MB. These UI read limits avoid unbounded memory usage; `readFileChunk` itself remains a bounded low-level operation. The native host accepts only root-relative item paths that resolve inside the active registered root. Operations do not follow child symbolic links, junctions, or other reparse points.

## Search troubleshooting

- **Windows Search unavailable:** filename searches can still use the live filesystem fallback. Enable the Windows Search service to restore indexed-content search.
- **A filename is missing:** use **Names** mode and enter the full or distinctive filename. Filename-like and zero-hit searches perform a bounded live scan. If the status says partial, narrow the approved root or search term. For indexed-content search, verify Windows indexing locations and wait for indexing to finish.
- **Names work but content does not:** confirm that the file type is configured to index file contents and that Windows has a content filter for that file type.
- **Content search is slow or empty:** try **Names** first; content results depend on Windows' configured index and file filters.
- **Search cancellation:** typing a new query cancels the previous query. Cancellation is best-effort while the Windows Search provider is opening a connection or executing a query.
- **A large result set appears incomplete:** PocketFiles caps a single search at 5,000 results; the live filename fallback also stops after 500,000 entries or 30 seconds. Refine the query or choose a narrower approved root.

## Native access and data

Registered roots are stored in `%LOCALAPPDATA%\PocketFiles\native-roots.json`. The extension remembers the active root ID in extension-local storage. Search requests run locally through the native host; no search text, filenames, or file content is sent to a PocketFiles server. `System.Search.Contents` is used only as a query restriction and is not selected or returned as content data.

The host exposes specific filesystem and search operations, not a shell or arbitrary command-execution interface. The `openFile` operation delegates one user-selected, root-confined item to its registered Windows shell association; it does not accept a command line or arbitrary executable. It runs as the current Windows user and does not require administrator privileges. The Native Messaging manifest allows only the exact extension ID supplied during installation.

## Uninstall

Run from this directory:

```powershell
.\Uninstall-NativeHost.ps1 -Browser Chrome
```

Use `-Browser Edge` for Edge. This removes the Native Messaging registration but leaves the published files and approved-root list in place. Remove `%LOCALAPPDATA%\PocketFiles` manually only when you also want to delete the saved roots.

## Troubleshooting installation

- **Host unavailable:** rerun `Start.bat` from the same project folder, select the browser where PocketFiles is loaded, and reload the extension.
- **Extension ID rejected or not verified:** ensure PocketFiles was loaded unpacked from the exact folder containing `manifest.json`. Enter the ID shown on that extension card. If profile metadata is not readable, compare the ID carefully with the one shown on the PocketFiles extension card and confirm it manually when prompted. The setup reads from the console directly; press Enter in the terminal, not in the browser.
- **Prebuilt host download fails:** confirm the matching GitHub Release contains the native-host ZIP and checksum. Install the .NET 10 SDK only if you are intentionally building from source.
- **A folder is unavailable:** the drive may be disconnected, the folder may have moved, or Windows may deny access. Choose it again from PocketFiles.
- **A linked directory will not open:** native browsing deliberately blocks traversal through child symbolic links, junctions, and other reparse-point directories.

The native host communicates over Chromium Native Messaging and does not make network requests at runtime. Normal setup downloads the precompiled release binary and checksum over HTTPS; NuGet is used only for developer source builds and CI.


### Reinstalling while Chrome is open

The installer publishes every build into `publish\releases\<unique-build-id>` and then updates the Native Messaging manifest to point at the new executable. This avoids trying to overwrite an executable that Chrome may still have running. Older release folders are retained while their host process is active; the installer removes only stale inactive releases it can safely inspect. You can run `Start.bat` again without manually terminating a running PocketFiles native host.


## Current installer notes

`Start.bat` calls the root-level `Setup-PocketFiles.ps1`. The setup script waits for Enter after the manual Load unpacked step, then asks for the Extension ID and verifies that it is registered in the selected browser profile for the exact loaded unpacked project path whenever that profile data is available. It uses direct console input and never launches the browser. It downloads the version-matched precompiled Native Host ZIP and SHA-256 checksum from the GitHub Release, verifies the checksum and valid Authenticode signature, and passes the trusted executable to `Install-NativeHost.ps1`. It prints the extensions page URL without opening a browser automatically. Normal users do not need the .NET SDK or NuGet. Contributors and CI can still request a source build with `-BuildFromSource`.

The browser requires the user to approve **Developer mode → Load unpacked** once when PocketFiles is distributed as an unpacked extension. Setup prints the correct extensions-page URL and waits for you to perform that action manually; it never opens the browser automatically and cannot silently install an unpacked extension on an unmanaged consumer browser.

`Install-NativeHost.ps1` verifies the generated manifest and registered per-user Native Messaging entry. If registration or verification fails, it restores the previously installed manifest. Host executables continue to install into unique release directories so running native-host processes are not overwritten.

Windows-native sessions do not load the browser indexer or open the browser IndexedDB catalogue. The browser modules are dynamically loaded only when the browser provider is selected, or when a saved browser folder is restored because the native host cannot connect. The **Use browser picker** action remains available while the Windows provider is connected.


## Release signing (maintainers)

### Release code signing

Public Windows releases require SignPath Authenticode signing for both `PocketFiles.NativeHost.exe` and the canonical root `Setup-PocketFiles.ps1`. The workflow is fail-closed: missing SignPath credentials, failed signing, or an invalid returned signature prevents release publication. End-user setup verifies the setup script signature and requires the Native Host to have a valid signature from the same publisher certificate; unsigned, untrusted, or differently signed binaries are rejected without a confirmation override.

Maintainers should configure the SignPath project, policy, and artifact configuration documented in the root `README.md`. The checked-in configuration template is `.signpath/artifact-configurations/windows-release.xml`. GitHub Actions requires the `SIGNPATH_API_TOKEN` secret and `SIGNPATH_ORGANIZATION_ID` variable. Do not store signing private keys or PFX files in the repository or GitHub Actions. Source builds remain available only for contributor development and CI tests; they are not accepted by the normal end-user setup path.
