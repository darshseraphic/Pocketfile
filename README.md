# PocketFiles

![PocketFiles](icons/logo.svg)

**A local-first file hub for Chromium browsers.** On Windows, PocketFiles can browse approved folders through a native filesystem host; browser-based folder access remains available as a fallback.

PocketFiles is a Manifest V3 extension for desktop Chromium browsers. The current project snapshot is **0.5.0** and requires **Chrome 116 or later**. It is installed locally using the browser's **Load unpacked** option.

## Features

- **Windows native browsing (Phase 1):** choose and register a folder with the native Windows picker, then request live directory listings from Windows without creating a duplicate PocketFiles file index.
- **Browser folder browsing:** when the Windows host is unavailable, use the browser File System Access API and the existing local catalogue.
- **Progressive loading:** browser mode pages the local catalogue; Windows native mode pages live directory results from the native host.
- **Search:** browser mode searches discovered file and folder names and paths, or explicitly traverses the connected folder with **Entire folder** search. Native Windows search is planned for a later phase.
- **Views:** browser mode includes All files, Recent, and Favorites; both modes support list or grid layout.
- **Virtualized lists:** mount only the visible portion of large lists and search results.
- **File previews:** browser mode previews images and PDFs, plus common text-based formats up to 2 MB.
- **File actions:** browser mode can save files, create ZIP archives, and extract supported ZIP archives.
- **Drag and drop:** browser mode supports compatible upload fields and copying dropped files into the connected folder.
- **Multi-selection:** browser mode can select individual files and folders, select direct children, and run supported bulk actions.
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
6. On Windows, install the [Windows Native Host](native-host/windows/README.md) for native folder selection and live browsing.
7. Select **Connect folder** and choose a folder. If the native host is not installed, PocketFiles falls back to browser folder access.

After changing extension files, return to the extensions page and select **Reload**.

## Windows native browsing (Phase 1)

The Windows native host communicates with the extension using Chromium Native Messaging. Its protocol includes a handshake, capability response, native folder picker, approved-root registration, and paged immediate-child directory listing. The host stores registered root paths for the current Windows user in `%LOCALAPPDATA%\PocketFiles\native-roots.json`.

In native mode, browsing asks Windows for the contents of the directory currently open. PocketFiles does not recursively scan the root, populate IndexedDB, or build its browser-mode trigram search index. The UI requests another 100-entry page as the user scrolls and requests a fresh listing after navigation or Refresh. The host confines paths to registered roots and refuses to follow child symbolic links, junctions, or other reparse-point directories.

Phase 1 is intentionally limited to folder selection, root management, connection status, and directory listing. Windows Search, file preview/open, file reading/writing, drag-and-drop, ZIP operations, and search integration are not included yet; those actions remain part of the browser-based fallback or later native phases. While native mode is active, unsupported controls are disabled or hidden.

See [the Windows Native Host setup guide](native-host/windows/README.md) for installation, troubleshooting, and uninstall instructions.

## How PocketFiles works

### 1. Connect and restore a folder

On Windows with the native host installed, **Connect folder** opens the Windows folder picker and registers the selected root. The native host saves approved roots in `%LOCALAPPDATA%\PocketFiles\native-roots.json`; PocketFiles saves the active root ID and restores it on later starts. Native mode lists the current directory directly from Windows and does not build an IndexedDB file catalogue.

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

A completed entire-folder discovery is reused for five minutes, unless a directory refresh invalidates the completion marker. Search is based on names and relative paths — **PocketFiles does not search inside file contents**.

The search worker is created when search is first used. It restores the saved path index from IndexedDB in bounded batches and maintains an in-memory trigram index for substring matching. Search results are fetched from IndexedDB in pages rather than loading every matching record into the side panel at once.

### 4. Metadata, previews, and file data

In browser mode, directory discovery stores names, relative paths, entry kinds, and browser-managed file or directory handles. File size, modification date, and MIME type are loaded only when a file row becomes visible. Metadata reads are limited to three concurrent operations and cached for five minutes.

PocketFiles does not retain a `File` object for every catalogue entry. It requests file data when an operation needs it, such as previewing or saving a file. A small cache of up to eight recently prepared files supports drag-and-drop; hover over a file briefly before dragging it to a compatible upload field.

Images and PDFs can be previewed. Common text formats — including TXT, Markdown, JSON, CSV, JavaScript, TypeScript, CSS, HTML, XML, LOG, and YAML — can be previewed when they are no larger than 2 MB. Other files can still be saved or used in supported drag-and-drop workflows.

### 5. Select files and folders

Click a file to preview it or a folder to open it. To enter multi-selection, use an item's checkbox. While at least one item is selected, clicking a file or folder row toggles that item's selection instead of opening or previewing it. Clear the selection to return to normal open and preview behavior.

The master checkbox beside the selection count selects or clears **all indexed direct files and folders in the current directory** in browser mode, including entries that have not yet been fetched into the visible page. In search, Recent, and Favorites views, it applies to the currently visible entries. Supported bulk actions depend on the browser APIs available.

### 6. ZIP and file operations

ZIP creation, extraction, saving, preview, and browser drag-and-drop remain available in browser folder mode. They are not yet wired to the Windows native provider; the native-mode UI hides or disables those actions until later phases.

## Data, privacy, and permissions

Browser mode stores the selected browser-managed directory handle and metadata catalogue in IndexedDB; it does not store file contents. Windows native mode stores approved root paths locally in `%LOCALAPPDATA%\PocketFiles\native-roots.json` and keeps the active root ID in extension-local storage. Directory metadata is requested from Windows as the user browses rather than persisted as a second file catalogue. The Phase 1 native host does not make network requests and runs as the current user without administrator privileges.

Theme preference, favorites, and recent items are stored using Chrome's local extension storage. The manifest declares `storage`, `sidePanel`, and `nativeMessaging` and does not declare website host permissions. Review [`security.md`](security.md) before installing the native host.

## Project structure

| File or directory | Purpose |
|---|---|
| `manifest.json` | Manifest V3 configuration, minimum browser version, entry points, and permissions. |
| `package.json` | Node.js module configuration and test command. |
| `sidepanel.html` / `sidepanel.css` | Side-panel markup, layout, themes, and component styling. |
| `sidepanel.js` | Browser-mode orchestration plus Windows-native connection, live directory paging, and provider-mode UI. |
| `native-bridge.js` | Correlated Chromium Native Messaging requests, timeouts, handshake validation, and disconnect handling. |
| `file-provider.js` / `providers/windows-provider.js` | Provider registry and Windows native filesystem adapter. |
| `index-db.js` | IndexedDB schema and APIs for directory pages, bounded catalogue chunks, and index metadata. |
| `indexer.js` | Batched directory discovery, handle resolution, metadata freshness, and scan cancellation. |
| `list-utils.js` | Ordered page merging, scroll paging thresholds, directory-child helpers, and virtualization calculations. |
| `search-worker.js` | On-demand trigram path index and substring search. |
| `selection-utils.js` | Selection summaries and individual/visible-item selection helpers. |
| `background.js` | Opens the side panel from the extension toolbar action. |
| `zip.js` | ZIP archive creation and extraction. |
| `icons/` | Extension icons and project logo. |
| `native-host/windows/` | C# Native Messaging host, root registry, directory listing, and Windows installer/uninstaller scripts. |
| `tests/` | Regression tests for database paging, restoration, indexing, search, selection, and virtualized lists. |
| `guide.md` | Extension and Windows Native Host installation, browser fallback, and troubleshooting. |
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

The tests cover the existing browser index/search behavior, native message framing and handshake contracts, Windows-provider response mapping, root-confinement checks, selection behavior, and virtualized-list calculations. They do not replace testing the extension in a real Chromium browser with actual folders and permissions.

## License

See [`LICENSE.txt`](LICENSE.txt) for the project's source-available license terms. Review the license before modifying, redistributing, or using the software commercially.
