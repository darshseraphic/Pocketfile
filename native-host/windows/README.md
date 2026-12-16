# PocketFiles Windows Native Host (v1.0.0)

The Windows native host connects PocketFiles to the local Windows filesystem and Windows Search index. It is a separate native component; loading the extension alone does not install it.

## Requirements

- Windows 10 or Windows 11 (x64).
- Chrome or Microsoft Edge with PocketFiles loaded as an unpacked extension.
- .NET 10 SDK on the machine used to install/build the host.
- The exact PocketFiles extension ID from `chrome://extensions` or `edge://extensions`.
- Windows Search enabled for indexed-content search. Filename searches can use the approved-root live fallback when Windows Search is unavailable or does not contain the queried item.

The installer publishes a self-contained `win-x64` host executable. End users do not need a separate .NET runtime after installation, but the .NET SDK is needed to build it from this source package. The build restores the `System.Data.OleDb` dependency as part of `dotnet publish`.

## One-step setup with Start.bat

1. Load PocketFiles as an unpacked extension and copy its 32-character extension ID from the browser extensions page.
2. From the project root (the directory containing `manifest.json`), double-click `Start.bat`.
3. Paste the extension ID when prompted.

`Start.bat` invokes PowerShell with a process-scoped execution-policy bypass, builds and publishes the native host, writes the Native Messaging manifest, and registers the host for Chrome. For Edge, run `Start.bat Edge` from Command Prompt or PowerShell. No administrator privileges are required.

After the script reports success, reload PocketFiles on the browser extensions page, open the side panel, and select **Connect folder**. The native Windows folder picker opens. Choose the folder to approve it for PocketFiles.

### Manual installer (alternative)

From this directory, run:

```powershell
.\Install-NativeHost.ps1 -ExtensionId YOUR_32_CHARACTER_EXTENSION_ID -Browser Chrome
```

Use `-Browser Edge` when PocketFiles is installed in Edge.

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

- **Host unavailable:** confirm the installer used the correct browser and current extension ID, then reload PocketFiles.
- **Extension ID changed:** rerun `Start.bat` and enter the current ID, or rerun the PowerShell installer.
- **Build fails:** confirm the .NET 10 SDK is installed and that package restore can reach NuGet; rerun `Start.bat`.
- **A folder is unavailable:** the drive may be disconnected, the folder may have moved, or Windows may deny access. Choose it again from PocketFiles.
- **A linked directory will not open:** native browsing deliberately blocks traversal through child symbolic links, junctions, and other reparse-point directories.

The native host communicates over Chromium Native Messaging and does not make network requests at runtime. Package restore during installation may access NuGet to download the build dependency.


### Reinstalling while Chrome is open

The installer publishes every build into `publish\releases\<unique-build-id>` and then updates the Native Messaging manifest to point at the new executable. This avoids trying to overwrite an executable that Chrome may still have running. Older release folders are retained while their host process is active; the installer removes only stale inactive releases it can safely inspect. You can run `Start.bat` again without manually terminating a running PocketFiles native host.


## PocketFiles 1.0.0 installer notes

The 1.0.0 `Start.bat` checks that the extension manifest and native installer are present, validates the 32-character Chrome/Edge extension ID, and offers an interactive browser selector when no browser argument is supplied. `Install-NativeHost.ps1` verifies the generated manifest and registered per-user Native Messaging entry. If registration or verification fails, it restores the previously installed manifest. Host executables continue to publish into unique release directories so running native-host processes are not overwritten.

Windows-native sessions do not load the browser indexer or open the browser IndexedDB catalogue. The browser modules are dynamically loaded only when the browser provider is selected, or when a saved browser folder is restored because the native host cannot connect. The **Use browser picker** action remains available while the Windows provider is connected.
