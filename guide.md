# Setup guide

PocketFiles is a Chromium Manifest V3 extension. Its Windows native provider supports direct filesystem browsing and Windows Search. The original browser File System Access mode remains available as a fallback.

## 1. Load the extension

1. Extract the project folder and keep it in a location you control.
2. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
3. Enable **Developer mode**.
4. Select **Load unpacked** and choose the project root — the folder containing `manifest.json`, `sidepanel.html`, and `background.js`.
5. Pin PocketFiles if desired, then open it from the toolbar.

## 2. Install the Windows Native Host

Requirements: Windows 10 or 11 (x64), Chrome or Edge, and the .NET 10 SDK on the machine used to build the host.

### Automatic setup

1. Copy PocketFiles' extension ID from `chrome://extensions` or `edge://extensions`.
2. From the project root, double-click `Start.bat`.
3. Paste the extension ID when prompted. The script builds and publishes the native host, creates its Native Messaging manifest, and registers it for Chrome.

For Edge, run `Start.bat Edge` from a terminal. The script uses PowerShell's process-scoped `-ExecutionPolicy Bypass`; it does not permanently change the system execution policy. It does not need administrator privileges.

After the installer reports success, reload PocketFiles on the browser extensions page. Open PocketFiles and select **Connect folder**. The native Windows folder picker appears. Choose the folder to register it.

### Manual setup

Alternatively, open PowerShell in `native-host/windows/` and run:

```powershell
.\Install-NativeHost.ps1 -ExtensionId YOUR_32_CHARACTER_EXTENSION_ID -Browser Chrome
```

Use `-Browser Edge` for Microsoft Edge.

The installer publishes a self-contained `win-x64` executable. The .NET 10 SDK is needed to build from source; end users do not need a separate .NET runtime after installation. The build restores `System.Data.OleDb` from NuGet. The approved root list is stored at `%LOCALAPPDATA%\PocketFiles\native-roots.json`.

PocketFiles remembers the last active root ID in extension-local storage and reconnects it when the host is available. Select **Change folder** to choose another directory. Remove a root through the host's registered-root management or uninstall the host's saved root file when appropriate.

## 3. Native Windows browsing

Native browsing requests live directory contents from Windows. Opening a folder requests its immediate children; PocketFiles does not recursively traverse the root, build a duplicate directory catalogue, or populate the browser-mode IndexedDB file index. The UI loads results in pages as you scroll. The host confines paths to registered roots and refuses to follow child symbolic links, junctions, and other reparse-point directories.

## 4. Windows Search (Phase 2)

When a Windows native root is active, the search box queries Windows Search's local `SystemIndex` catalogue rather than `search-worker.js`.

The two search-mode buttons provide:

- **Names:** search indexed filenames and item display names.
- **Names + content:** search names and indexed file content where Windows has a supported filter and has indexed that content.

Searches are scoped recursively to the currently approved root. Results are mapped to root-relative paths and fetched in batches of up to 100. A single query is capped at 5,000 results. Typing a newer query cancels the previous request; cancellation of a provider operation is best-effort.

Windows Search remains the primary search source. For filename queries that look like a full filename (for example, `project.nuget.cache`) and for queries with no indexed matches, PocketFiles also performs a bounded, on-demand scan of the currently approved folder. This catches files in unindexed build directories such as `obj/` without creating a persistent PocketFiles catalogue. The live fallback is limited to 500,000 directory entries or 30 seconds per request, whichever comes first; if either limit is reached, the status indicates that the scan was partial. It never follows symbolic links, junctions, or other reparse points. Content search still depends on Windows' file-type indexing settings and installed content filters. When the query can only be evaluated by file contents, excluded or unindexed content may not appear.

Native mode supports direct browsing, Windows Search, and Phase 3 native file operations:

- **Metadata:** fetch current size, timestamps, type, extension, hidden/read-only state, and MIME hint directly from Windows.
- **Preview and reading:** reads file data in bounded 480 KiB native-message chunks. The side panel previews images and PDFs up to 40 MB and common text formats up to 2 MB. Downloads are currently limited to 256 MB per operation to avoid unbounded extension memory use.
- **Open:** use the Windows default application for the selected file.
- **Reveal:** open File Explorer with the selected item highlighted, or open the selected directory.
- **Copy/Paste:** Copy selected file/folder paths to the persistent Windows file clipboard as `CF_HDROP`; paste in File Explorer or file-aware Chrome applications with Ctrl+V. To paste files copied in File Explorer into PocketFiles, focus the file list and press Ctrl+V or use the Paste toolbar button. Clipboard paste copies into the current approved folder, never moves or overwrites, and rejects cut operations and reparse-point sources.
- **ZIP creation:** create an archive directly in the current directory. Reparse-point items are skipped and output names are made unique.
- **ZIP extraction:** extract into a new uniquely named subfolder beside the archive. The extractor rejects absolute/traversal paths, Unix symbolic links, Windows reparse-point entries, and reserved Windows device names; it caps archives at 20,000 entries and 1 GiB of expanded data, and does not overwrite existing items.

All Phase 3 native operations require paths relative to the active approved root. Child symbolic links, junctions, and other reparse points are not followed. Browser mode continues to use its existing browser-managed file operations and fallback search implementation.

## 5. Native file management (Phase 4)

When Windows native mode is active, select one or more items to expose the native file-management toolbar. **Open** launches a selected file using its Windows file association; **Properties** reads current metadata from Windows; **Rename** changes a single item's name; **Move** moves selected items to a destination path relative to the approved root; **Move to Recycle Bin** sends selected items to the Windows Recycle Bin; **Reveal** shows an item in File Explorer; and the existing Copy, ZIP, and Extract actions continue to use native Windows operations.

Use the **New folder** button beside Refresh to create a folder in the current directory. The Move dialog accepts a destination path relative to the selected root (for example, `Documents/Archive`); leave it empty to move to the root. Existing destinations are not overwritten. Selecting a folder and one of its descendants together is rejected for move/delete operations.

You can also drop up to 100 files onto the current directory. Files are uploaded to Windows in 320 KiB chunks, with a per-file limit of 256 MiB. A temporary file is assembled in the destination folder and moved into place only after the full upload is received. Name conflicts receive an available numbered filename.

Delete is a Recycle Bin operation, not a permanent deletion. PocketFiles asks for confirmation before it sends selected items to Windows. If Windows refuses one item, the UI reports partial success and retains the metadata for failed items.

## 6. Use browser folder mode (fallback)

When the native host is not installed or cannot connect, **Connect folder** falls back to the browser's File System Access picker. Choose a folder and grant access when prompted. This mode stores a directory handle and discovered metadata in IndexedDB and retains the existing search, preview, ZIP, and other browser-supported workflows.

The browser may request permission again after a restart. Select **Reconnect folder** to grant access to the previously saved browser folder. If its handle is no longer valid, select **Change folder**.

## 7. Browse and search in browser mode

The search-scope button cycles between **Discover** and **Entire folder**. Discover searches paths already present in the local index. Entire folder explicitly traverses nested directories before searching. Normal browsing discovers only the currently opened directory's immediate children.

The browser-mode list loads the first 100 entries and fetches further pages as you scroll. Click a folder to open it or a file to preview it. Use checkboxes for multi-selection. Supported browser-mode actions include saving files and creating or extracting supported ZIP archives.

## 8. Uninstall the Windows host

Run this in PowerShell from `native-host/windows/`:

```powershell
.\Uninstall-NativeHost.ps1 -Browser Chrome
```

Use `-Browser Edge` for Edge. The script removes the browser's Native Messaging registration but leaves the published executable and approved-root data in place. To remove saved roots as well, delete `%LOCALAPPDATA%\PocketFiles` manually.

## Troubleshooting

- **Windows host unavailable:** confirm the installer used the exact current extension ID and the same browser, then reload PocketFiles.
- **Extension ID changed:** rerun `Start.bat` and enter the new ID.
- **Native host build fails:** install the .NET 10 SDK and confirm NuGet package restore is available.
- **Windows Search returns no results:** try **Names** mode with the full filename. Filename-like and zero-hit searches also check the live approved folder, even when Windows has not indexed it. Content search still needs the Windows Search service and content filters.
- **Content results are missing:** confirm Windows indexes file contents for that file type and has an appropriate content filter.
- **Search seems incomplete:** the host caps each query at 5,000 matches. Live filename fallback is bounded to 500,000 entries or 30 seconds and reports a partial scan when a limit is reached.
- **A registered folder is unavailable:** the drive may be disconnected, the folder may have moved, or Windows may deny access. Choose it again.
- **A child folder will not open:** native browsing deliberately does not follow symbolic links, junctions, or other reparse-point directories.
- **Browser folder permission is needed:** select **Reconnect folder** and grant browser permission again.
- **ZIP extraction fails:** the built-in reader supports Store and Deflate entries. Encrypted archives and ZIP64 are not supported.

For security details, see [security.md](security.md). For host-specific setup notes, see [`native-host/windows/README.md`](native-host/windows/README.md).


## Folder picker fallback

Use **Connect folder** or **Change folder** for the Windows-native picker. If the native host is unavailable or the Windows picker fails, PocketFiles exposes **Use browser picker** as a separate action. Click that button directly to open the browser folder dialog; do not trigger the browser picker through an automatic native-host fallback because Chromium requires a live user gesture.


## Copy and paste in Windows native mode

1. Select one or more files or folders in PocketFiles and choose **Copy** or press **Ctrl+C**.
2. Switch to File Explorer and press **Ctrl+V** to paste them.
3. To import files from Explorer, copy them there with **Ctrl+C**, return to PocketFiles, open the destination folder, and press **Ctrl+V** or click the toolbar **Paste** button.

PocketFiles only imports clipboard paths that Windows exposes as a file list (`CF_HDROP`). It copies items into the currently open approved root and does not support pasting a Cut operation. A Chrome website must provide a file-aware paste/drop target to accept file clipboard data; a normal text field or address bar accepts text, not files.
