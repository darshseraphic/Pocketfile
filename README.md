# PocketFiles

![PocketFiles](icons/logo.svg)

**A local-first file hub for Chromium browsers.** On Windows, PocketFiles can browse approved folders through a native filesystem host; browser-based folder access remains available as a fallback.

PocketFiles is a Manifest V3 extension for desktop Chromium browsers. The current project snapshot is **0.8.3** and requires **Chrome 116 or later**. It is installed locally using the browser's **Load unpacked** option.

## Features

- **Windows native browsing:** choose and register a folder with the native Windows picker, then request live directory listings from Windows without creating a duplicate PocketFiles file index.
- **Browser folder browsing:** when the Windows host is unavailable, use the browser File System Access API and the existing local catalogue.
- **Progressive loading:** browser mode pages the local catalogue; Windows native mode pages live directory results from the native host.
- **Windows Search (Phase 2):** native mode queries Windows Search `SystemIndex` for indexed names or indexed content within the active approved root. Filename-like and zero-hit searches also use a bounded live filesystem fallback to find files in unindexed folders such as `obj/`; content search remains dependent on Windows indexing. Browser mode retains its local search index.
- **Views:** browser mode includes All files, Recent, and Favorites; both modes support list or grid layout.
- **Virtualized lists:** mount only the visible portion of large lists and search results.
- **Native file operations (Phases 3–4):** Windows mode reads metadata and file contents, previews supported files, opens items in their Windows app, reveals items in File Explorer, copies paths to the Windows file clipboard (CF_HDROP), pastes clipboard files into the active folder with Ctrl+V, creates/extracts ZIP archives, creates folders, renames/moves items, sends deletions to the Recycle Bin, and accepts dropped files through chunked native writes.
- **Browser file actions:** browser mode retains previews, downloads, ZIP creation/extraction, and supported drag-and-drop workflows.
- **Multi-selection:** both modes support selection; Windows mode routes copy and ZIP actions through the native host while browser mode uses browser-managed handles.
- **Themes:** follow the system theme by default or switch between light and dark appearance.

## Install PocketFiles

### Get the source

Clone the repository:

```bash
git clone https://github.com/darshseraphic/Pocketfile.git
```

You can also download the repository as a ZIP and extract it. Keep the project in a location you control.

### Load the extension

1. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
2. Enable **Developer mode**.
3. Select **Load unpacked**.
4. Choose the PocketFiles project root — the directory containing `manifest.json`, `sidepanel.html`, and `background.js`.
5. Pin PocketFiles to the toolbar if desired, then open it.
6. On Windows, run `Start.bat` from the project root, enter the extension ID, and let it build/register the native host. Each install publishes to a unique release folder so a host process still running from Chrome does not block the next update. Use `Start.bat Edge` for Edge. See the [Windows Native Host notes](native-host/windows/README.md) for requirements and manual installation.
7. Reload PocketFiles on the browser extensions page, then select **Connect folder** and choose a folder. If the native host is not installed, PocketFiles falls back to browser folder access.

After changing extension files, return to the extensions page and select **Reload**.

## Windows native integration (Phases 1–4)

The Windows native host communicates with the extension using Chromium Native Messaging. It provides a versioned handshake, capability detection, native folder picker, approved-root registration, lazy cursor-based immediate-child directory listing, and Windows Search. The host stores approved root paths for the current Windows user in `%LOCALAPPDATA%\PocketFiles\native-roots.json`.

In native mode, browsing asks Windows for the contents of the directory currently open. PocketFiles does not recursively scan the root, populate IndexedDB, or build its browser-mode trigram search index. The UI requests more directory entries as the user scrolls. Each native page advances a short-lived opaque cursor rather than rescanning and sorting the entire directory for every page. The host confines browsing paths to registered roots and refuses to follow child symbolic links, junctions, or other reparse-point directories.

### Windows Search

When a native root is active, searching queries the local Windows Search `SystemIndex` catalogue through `ISearchQueryHelper` and the Windows Search OLE DB provider. The two native search-mode buttons are **Names** and **Names + content**. **Names** searches indexed filenames and item display names; **Names + content** also searches indexed file content when Windows has indexed that content and a suitable file-type filter is available. Searches are scoped recursively to the currently active approved root. Results are mapped to root-relative PocketFiles records, returned in batches of up to 100, and capped at 5,000 results per query. A new query cancels the previous request on a best-effort basis.

Windows Search may omit files in excluded or unindexed locations. For filename-like queries (such as `project.nuget.cache`) and queries with no indexed matches, PocketFiles supplements `SystemIndex` with a bounded live scan of the selected root. The live fallback checks at most 500,000 entries or 30 seconds, never follows reparse points, and does not create a persistent PocketFiles search catalogue. Indexed-content matches still depend on Windows' configured filters and index coverage. Browser mode continues to use its local index and search worker.

Phase 3 adds native file metadata, chunked file reads, in-app previews for supported images/PDFs/text files, opening with the Windows default application, revealing items in File Explorer, persistent CF_HDROP clipboard copy/paste, and native ZIP creation/extraction. Native operations are confined to the selected approved root, reject child reparse points, and run locally. See [the Windows Native Host notes](native-host/windows/README.md) for installation, operation limits, security behavior, troubleshooting, and uninstall instructions.

PocketFiles 0.8.5 also adds a dedicated, confirmation-protected **Run in Windows** action for `.exe`, `.com`, `.scr`, `.bat`, and `.cmd` files. It delegates to the Windows Shell `open` verb, supplies no command-line arguments, does not request elevation, and runs only a file selected from an approved root. PowerShell scripts, installers, shortcuts, and other script types are not included in this direct Run action.

The source-level baseline and Phase 4 coverage are recorded in [`NATIVE-OPERATIONS-AUDIT.md`](NATIVE-OPERATIONS-AUDIT.md).

Phase 4 connects those APIs to everyday file-management workflows. The native selection toolbar exposes **Open**, **Run** for supported executable/command-script types, **Properties**, **Rename**, **Move**, **Move to Recycle Bin**, **Reveal**, **Copy**, **Create ZIP**, and **Extract** where applicable. A **New folder** action is available beside the directory refresh controls. Dropping files onto the browser card writes them into the active Windows folder using a bounded chunked upload protocol. Rename and move refuse to overwrite existing items; multi-item moves prevalidate destinations and attempt rollback if a move fails. Delete is confirmed in PocketFiles and sends items to the Windows Recycle Bin. Properties are read live from Windows.

## How PocketFiles works

### 1. Connect and restore a folder

On Windows with the native host installed, **Connect folder** opens the Windows folder picker and registers the selected root. The native host saves approved roots in `%LOCALAPPDATA%\PocketFiles\native-roots.json`; PocketFiles saves the active root ID and restores it on later starts. Native mode lists the current directory directly from Windows and does not build an IndexedDB file catalogue. Search queries Windows Search within the active approved root and supplements filename-like or zero-hit queries with a bounded live filesystem check for unindexed files.

Without the native host, PocketFiles uses the browser File System Access API. The browser asks for read/write access because browser mode can save files and extract ZIP archives into the connected directory.

In browser mode, PocketFiles stores the selected directory handle and a local metadata index. The first 100 entries for the active directory are loaded initially; further 100-entry pages are fetched as you scroll. The rest of the catalogue stays in IndexedDB until it is needed.

The browser may require permission to be granted again after a restart. In that case, the saved catalogue remains available for browsing and searching discovered entries. Select **Reconnect folder** to request access to the saved directory handle. File operations and discovery of entries that have not yet been indexed require permission to be restored. If the saved handle is no longer valid, use **Change folder** to choose the directory again.

### 2. Browse and discover directories

Normal browsing discovers only the immediate children of the directory currently being viewed. Opening a nested folder discovers that folder's direct children; unopened descendant folders are not recursively scanned during ordinary browsing.

When a directory needs to be checked, PocketFiles enumerates its entries in batches of up to 200 and saves them incrementally. It does not read file contents during discovery. Directory surfaces are cached for five minutes. Select **Refresh** to rescan the current directory immediately. Changes made outside PocketFiles may remain unlisted until the directory is refreshed or its cache expires.

### 3. Search: Discover and Entire folder

The search-scope button is a single cycling button:

- **Discover** searches file and folder paths already present in PocketFiles' local index. It does not open unopened folders to find more entries.
- **Entire folder** first traverses the connected directory tree, including nested folders that have not previously been opened, and then searches the discovered paths. The scan shows progress and can be cancelled. Entries successfully discovered before cancellation remain in the local index.

A completed entire-folder discovery is reused for five minutes, unless a directory refresh invalidates the completion marker. Browser-mode search is based on discovered names and relative paths — **browser mode does not search inside file contents**. Native Windows mode uses Windows Search, including indexed content when available.

The search worker is created when search is first used. It restores the saved path index from IndexedDB in bounded batches and maintains an in-memory trigram index for substring matching. Search results are fetched from IndexedDB in pages rather than loading every matching record into the side panel at once.

### 4. Metadata, previews, and file data

In browser mode, directory discovery stores names, relative paths, entry kinds, and browser-managed file or directory handles. File size, modification date, and MIME type are loaded only when a file row becomes visible. Metadata reads are limited to three concurrent operations and cached for five minutes.

PocketFiles does not retain a `File` object for every catalogue entry. It requests file data when an operation needs it, such as previewing or saving a file. A small cache of up to eight recently prepared files supports drag-and-drop; hover over a file briefly before dragging it to a compatible upload field.

Images and PDFs can be previewed. Common text formats — including TXT, Markdown, JSON, CSV, JavaScript, TypeScript, CSS, HTML, XML, LOG, and YAML — can be previewed when they are no larger than 2 MB. Other files can still be saved or used in supported drag-and-drop workflows.

### 5. Select files and folders

Click a file to preview it or a folder to open it. To enter multi-selection, use an item's checkbox. While at least one item is selected, clicking a file or folder row toggles that item's selection instead of opening or previewing it. Clear the selection to return to normal open and preview behavior.

The master checkbox beside the selection count selects or clears **all indexed direct files and folders in the current directory** in browser mode, including entries that have not yet been fetched into the visible page. In search, Recent, and Favorites views, it applies to the currently visible entries. Supported bulk actions depend on the browser APIs available.

### 6. ZIP and file operations

In Windows native mode, selected files and folders can be copied to the persistent Windows file clipboard (CF_HDROP) and pasted into File Explorer or file-aware Chrome applications. Copy files in File Explorer and press Ctrl+V inside PocketFiles, or use the Paste toolbar button, to copy them into the current approved folder. Clipboard paste is copy-only; cut operations are rejected. Selected items can also be archived directly in the current directory or revealed in File Explorer. A single selected ZIP can be extracted into a new subfolder. Selecting a file opens its PocketFiles preview; supported previews read file data through bounded native chunks, while **Open in Windows** launches the default application. Downloads are supported up to 256 MB per operation. Browser mode retains its browser-managed preview, ZIP, save, and drag-and-drop workflows.

## Data, privacy, and permissions

Browser mode stores the selected browser-managed directory handle and metadata catalogue in IndexedDB; it does not store file contents. Windows native mode stores approved root paths locally in `%LOCALAPPDATA%\PocketFiles\native-roots.json` and keeps the active root ID in extension-local storage. Directory metadata is requested from Windows as the user browses rather than persisted as a second file catalogue. The native host does not make network requests at runtime and runs as the current user without administrator privileges. Windows Search queries stay local and are restricted to the active approved root.

Theme preference, favorites, and recent items are stored using Chrome's local extension storage. The manifest declares `storage`, `sidePanel`, and `nativeMessaging` and does not declare website host permissions. Review [`security.md`](security.md) before installing the native host.

## Project structure

| File or directory | Purpose |
|---|---|
| `manifest.json` | Manifest V3 configuration, minimum browser version, entry points, and permissions. |
| `package.json` | Node.js module configuration and test command. |
| `sidepanel.html` / `sidepanel.css` | Side-panel markup, layout, themes, and component styling. |
| `sidepanel.js` | Browser-mode orchestration plus Windows-native connection, live directory paging, Windows Search, and provider-mode UI. |
| `native-bridge.js` | Correlated Chromium Native Messaging requests, timeouts, handshake validation, cancellation, and disconnect handling. |
| `file-provider.js` / `providers/windows-provider.js` | Provider registry and Windows native filesystem/search adapter. |
| `index-db.js` | IndexedDB schema and APIs for directory pages, bounded catalogue chunks, and index metadata. |
| `indexer.js` | Batched directory discovery, handle resolution, metadata freshness, and scan cancellation. |
| `list-utils.js` | Ordered page merging, scroll paging thresholds, directory-child helpers, and virtualization calculations. |
| `search-worker.js` | On-demand trigram path index and substring search for browser mode; not used by native Windows search. |
| `selection-utils.js` | Selection summaries and individual/visible-item selection helpers. |
| `background.js` | Opens the side panel from the extension toolbar action. |
| `zip.js` | ZIP archive creation and extraction. |
| `icons/` | Extension icons and project logo. |
| `native-host/windows/` | C# Native Messaging host, root registry, directory listing, Windows Search COM/OLE DB client, cancellable search manager, and installer/uninstaller scripts. |
| `tests/` | Regression tests for database paging, restoration, indexing, search, selection, and virtualized lists. |
| `Start.bat` | Prompts for the extension ID and runs the Windows native host build/registration steps. |
| `guide.md` | Extension and Windows Native Host installation, browser fallback, search behavior, and troubleshooting. |
| `security.md` | Security model and vulnerability reporting instructions. |
| `CHANGELOG.md` | Summary of documented project changes. |
| `CONTRIBUTING.md` / `contribution.md` | Contribution instructions and project guidance. |
| `LICENSE.txt` | License terms for the project. |

## Try the sample files

For a safe first test, connect a disposable folder containing a few sample files and nested directories.

## Test multi-image workflows

[Nomdiare](http://darshseraphic.github.io/Nomdiare/) is a small image counter for testing PocketFiles' multi-image workflow. Paste or drag images onto the page to check how many are detected. See the [Nomdiare repository](https://github.com/darshseraphic/Nomdiare).

## Development and tests

The project includes Node.js regression tests in `tests/`. From the project root, run:

```bash
node --test tests/*.test.mjs
```

The tests cover the existing browser index/search behavior, native message framing and handshake contracts, Windows-provider directory/search response mapping, cancellation wiring, root-confinement checks, installer automation, selection behavior, and virtualized-list calculations. They do not replace testing the extension in a real Chromium browser with actual folders and permissions.

## License

See [`LICENSE.txt`](LICENSE.txt) for the project's source-available license terms. Review the license before modifying, redistributing, or using the software commercially.


### Folder picker fallback (0.7.2)

Windows-native folder selection remains the primary path. If the native host is unavailable, use the separate **Use browser picker** button. This button calls the browser File System Access picker directly from a user click, avoiding Chromium `DOMException` errors caused by losing transient user activation during an asynchronous native-host connection attempt.


### Windows clipboard (native mode)

In Windows native mode, select items and use **Copy** or **Ctrl+C** to place a standard Windows file list on the clipboard. In File Explorer, press **Ctrl+V** to paste the selected files/folders. To copy files from File Explorer into PocketFiles, navigate to the destination folder and use **Ctrl+V** or the toolbar **Paste** button. Clipboard paste copies into the currently open approved folder; it does not move or delete the original files.

Chromium websites can receive file clipboard data only where the page implements a file-aware paste/drop target and browser security policy permits it. PocketFiles' own Paste action imports the clipboard directly through the Windows native host.
