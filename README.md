# PocketFiles

![PocketFiles](icons/logo.svg)

**A local-first file hub for Chromium browsers.** Browse, search, preview, and manage files from a folder you choose — directly in the browser side panel.

PocketFiles is a Manifest V3 extension for desktop Chromium browsers. The current project snapshot is **0.4.2** and requires **Chrome 116 or later**. It is installed locally using the browser's **Load unpacked** option.

## Features

- **Folder browsing:** connect a folder and navigate its accessible subfolders with breadcrumbs.
- **Progressive loading:** restore the current directory first, fetch additional entries as you scroll, and keep the rest of the saved catalogue in IndexedDB.
- **Search:** search discovered file and folder names and paths, or explicitly traverse the connected folder with **Entire folder** search.
- **Views:** switch between All files, Recent, and Favorites; use list or grid layout.
- **Virtualized lists:** mount only the visible portion of large lists and search results.
- **File previews:** preview images and PDFs, plus common text-based formats up to 2 MB.
- **File actions:** save files, create ZIP archives, and extract supported ZIP archives.
- **Drag and drop:** drag files to compatible browser upload fields or drop files into the connected folder. Hover over a file briefly before dragging so PocketFiles can prepare it.
- **Multi-selection:** select individual files and folders, select all direct children of the current folder, and perform supported bulk actions.
- **Native file Copy:** use the optional Desktop Bridge to copy selected files and folders to the operating-system file clipboard.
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
6. Select **Connect folder**, choose a folder, and grant the requested read/write access.

The included [`sample-files/`](sample-files/) directory is available for a first test. After changing extension files, return to the extensions page and select **Reload**.

## How PocketFiles works

### 1. Connect and restore a folder

Select **Connect folder** and choose the directory you want PocketFiles to manage. The browser asks for read/write access because PocketFiles can save files and extract ZIP archives into that directory.

PocketFiles stores the selected directory handle and a local metadata index. When the side panel is opened again, it restores the active directory from the saved index instead of loading the entire catalogue into the interface. The first 100 entries for the active directory are loaded initially; further 100-entry pages are fetched as you scroll. The rest of the catalogue stays in IndexedDB until it is needed.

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

Directory discovery stores names, relative paths, entry kinds, and browser-managed file or directory handles. File size, modification date, and MIME type are loaded only when a file row becomes visible. Metadata reads are limited to three concurrent operations and cached for five minutes.

PocketFiles does not retain a `File` object for every catalogue entry. It requests file data when an operation needs it, such as previewing or saving a file. A small cache of up to eight recently prepared files supports drag-and-drop; hover over a file briefly before dragging it to a compatible upload field.

Images and PDFs can be previewed. Common text formats — including TXT, Markdown, JSON, CSV, JavaScript, TypeScript, CSS, HTML, XML, LOG, and YAML — can be previewed when they are no larger than 2 MB. Other files can still be saved or used in supported drag-and-drop workflows.

### 5. Select files and folders

Click a file to preview it or a folder to open it. To enter multi-selection, use an item's checkbox. While at least one item is selected, clicking a file or folder row toggles that item's selection instead of opening or previewing it. Clear the selection to return to normal open and preview behavior.

The master checkbox beside the selection count selects or clears **all indexed direct files and folders in the current directory** in the All files view, including entries that have not yet been fetched into the visible page. In search, Recent, and Favorites views, it applies to the currently visible entries. Supported bulk actions include saving, ZIP creation/extraction where applicable, and native Copy when the Desktop Bridge is installed.

### 6. ZIP and native file Copy

PocketFiles can create ZIP archives from selected files and folders and extract supported ZIP archives into the connected folder. The built-in ZIP reader supports Store and Deflate entries; encrypted archives and ZIP64 are not supported.

The **Copy** action uses the optional Desktop Bridge to make selected files and folders available on the operating-system file clipboard, so they can be pasted into supported file managers. The bridge stages temporary copies in the system's `PocketFilesClipboard` temp folder and places those paths on the clipboard. It does not move or modify the originals. Staging folders older than seven days are removed during a later Copy operation.

Browsing, previews, Save, and ZIP actions do not require the Desktop Bridge. See the [setup guide](guide.md#install-the-desktop-bridge) for installation instructions.

## Data, privacy, and permissions

PocketFiles processes folder data locally in the extension. The selected folder handle and its metadata index are stored in IndexedDB on this device. The index contains discovered names, relative paths, entry types, browser-managed handles, and lazily hydrated metadata such as file size, modification time, and MIME type; it does **not** store file contents. The IndexedDB database is version 4 and upgrades older local indexes in place.

Theme preference, favorites, and recent items are stored using Chrome's local extension storage. The manifest declares the `storage`, `sidePanel`, and `nativeMessaging` permissions and does not declare website host permissions. The Desktop Bridge communicates with the extension through Chromium Native Messaging and does not use the network. Review [`security.md`](security.md) before connecting folders or installing the bridge.

## Project structure

| File or directory | Purpose |
|---|---|
| `manifest.json` | Manifest V3 configuration, minimum browser version, entry points, and permissions. |
| `sidepanel.html` / `sidepanel.css` | Side-panel markup, layout, themes, and component styling. |
| `sidepanel.js` | Folder connection, restoration, navigation, paging, search coordination, previews, selection, and file actions. |
| `index-db.js` | IndexedDB schema and APIs for directory pages, bounded catalogue chunks, and index metadata. |
| `indexer.js` | Batched directory discovery, handle resolution, metadata freshness, and scan cancellation. |
| `list-utils.js` | Ordered page merging, scroll paging thresholds, directory-child helpers, and virtualization calculations. |
| `search-worker.js` | On-demand trigram path index and substring search. |
| `selection-utils.js` | Selection summaries and individual/visible-item selection helpers. |
| `background.js` | Opens the side panel from the extension toolbar action. |
| `zip.js` | ZIP archive creation and extraction. |
| `icons/` | Extension icons and project logo. |
| `sample-files/` | Example documents, nested folders, and a sample ZIP archive. |
| `native-host/` | Optional Desktop Bridge implementation and platform installers. |
| `tests/` | Regression tests for database paging, restoration, indexing, search, selection, and virtualized lists. |
| `guide.md` | Installation, Desktop Bridge setup, and troubleshooting. |
| `security.md` | Security model and vulnerability reporting instructions. |
| `CHANGELOG.md` | Summary of documented project changes. |
| `CONTRIBUTING.md` / `contribution.md` | Contribution instructions and project guidance. |
| `LICENSE.txt` | License terms for the project. |

## Try the sample files

Use the included [`sample-files/`](sample-files/) directory to explore PocketFiles without connecting a personal folder. It contains example documents, nested folders, and a sample ZIP archive.

## Test multi-image workflows

[Nomdiare](http://darshseraphic.github.io/Nomdiare/) is a small image counter for testing PocketFiles' multi-image workflow. Paste or drag images onto the page to check how many are detected. See the [Nomdiare repository](https://github.com/darshseraphic/Nomdiare).

## Development and tests

The project includes Node.js regression tests in `tests/`. From the project root, run:

```bash
node --test tests/*.test.mjs
```

The tests cover IndexedDB paging helpers, restoration behavior, incremental directory reconciliation, search-worker indexing, selection behavior, and virtualized-list calculations. They do not replace testing the extension in a real Chromium browser with actual folders and permissions.

## License

See [`LICENSE.txt`](LICENSE.txt) for the project's source-available license terms. Review the license before modifying, redistributing, or using the software commercially.
