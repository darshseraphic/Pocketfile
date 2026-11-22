# PocketFiles

![PocketFiles](icons/logo.svg)

**A local-first file hub for Chromium browsers.** Browse, search, preview, and manage files from a folder you choose — directly in the browser's side panel.

PocketFiles is a Manifest V3 extension for desktop Chromium browsers. It requires Chrome 116 or later and is installed locally with the browser's **Load unpacked** option.

## Features

- **Folder browsing:** connect a folder and browse its accessible subfolders.
- **Search and navigation:** search file and folder names, use breadcrumbs, and switch between All files, Recent, and Favorites.
- **Persistent local index:** restore discovered entries quickly and refresh each directory surface on demand.
- **Flexible views:** browse in list or grid layout, with virtualized rendering for large result sets.
- **File previews:** preview images, PDFs, and common text-based files up to 2 MB.
- **Drag and drop:** drag files to supported upload fields or drop files into the connected folder.
- **File actions:** save files, create ZIP archives, and extract supported ZIP archives.
- **Native file Copy:** copy selected files and folders to the operating-system file clipboard with the optional Desktop Bridge.
- **Themes:** choose System, Light, or Dark appearance.

## How to install extension for now?

go to the repository, copy the SSH of the repository and clone the extension from the git command, else run this command itself:

```powershell
git clone https://github.com/darshseraphic/Pocketfile.git
```

After the extension download successfully, follow the guide.md in the folder to continue the installation.

## How PocketFiles works

### 1. Connect a folder

Open PocketFiles and select **Connect folder**. Choose the folder you want to work with and grant the browser's requested read/write access. PocketFiles uses that folder selection for its file operations.

### 2. Browse and find files

PocketFiles discovers only the immediate children of the folder currently being browsed. Opening a directory discovers that directory's direct children; unopened nested folders are left untouched. Search defaults to **Discover**, which searches the catalogue already found. Tap the search-scope button to cycle between **Discover** and **Entire folder**; **Entire folder** explicitly traverses nested directories before searching, with progress and a Cancel control. Completed whole-folder discovery is reused for five minutes. File size, modification date, and MIME type are hydrated only for visible rows, with at most three concurrent reads and a five-minute metadata freshness window. Large file lists and search results are virtualized so only the visible rows are mounted, and direct folder navigation uses a cached parent-to-children lookup. The saved catalogue is displayed first on later openings. Select **Refresh** to rescan the current directory surface immediately. Changes made outside PocketFiles may remain unlisted until that directory is reopened after its five-minute cache window or manually refreshed. If the browser asks for folder permission again after a restart, the cached catalogue remains available for browsing and search; select **Reconnect folder** to grant access. Actions that read or write actual files remain unavailable until access is restored. Search by file or folder name, navigate with breadcrumbs, and switch between **All files**, **Recent**, and **Favorites**. Choose list or grid view to suit the task.

### 3. Preview and manage files

Click a file to preview it or a folder to open it. To select items, check an item checkbox; while selection is active, clicking a file or folder row adds or removes that item instead of opening or previewing it. The checkbox beside the selection count selects or clears all items currently shown (the current folder’s direct children in **All files** view). Clear the selection to return to normal open and preview behavior. Save files, create ZIP archives, extract supported ZIP archives, or use drag and drop with compatible browser destinations. The built-in ZIP reader supports Store and Deflate entries; encrypted archives and ZIP64 are not supported.

### 4. Copy files to your desktop

The **Copy** action uses the optional Desktop Bridge to make selected files and folders available on the operating-system file clipboard. The bridge stages temporary copies in the system's `PocketFilesClipboard` temp folder and places those paths on the clipboard. It does not move or modify the originals. Staging folders older than seven days are removed during a later Copy operation.

Browsing, previews, Save, and ZIP actions work without the Desktop Bridge. See the [setup guide](guide.md#install-the-desktop-bridge) to install it on Windows, macOS, or Linux.

### 5. Understand where data is stored

The selected folder handle and a local index are stored in IndexedDB. The index records discovered names, relative paths, entry types, browser-managed file or directory handles, and lazily hydrated file metadata such as size, modification time, and MIME type; it does not store file contents. Preferences such as theme, favorites, and recent items use Chrome's local extension storage. File browsing and processing take place locally in the extension.

## Try the sample files

Use the included [`sample-files/`](sample-files/) folder to explore PocketFiles without connecting a personal folder. It contains example documents, nested folders, and a sample ZIP archive.

## Test multi-image workflows

[Nomdiare](http://darshseraphic.github.io/Nomdiare/) is a small image counter for testing PocketFiles' multi-image workflow. Paste or drag images onto the page to check how many are detected. See the [Nomdiare repository](https://github.com/darshseraphic/Nomdiare).

## Get the source

Download or clone the PocketFiles project, then locate the project root — the folder that contains the top-level `manifest.json`. Load this project root in the browser.

## Install PocketFiles

1. Extract the project source and keep the folder in a location you control.
2. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
3. Enable **Developer mode**.
4. Select **Load unpacked**.
5. Choose the PocketFiles project root — the folder containing `manifest.json` directly.
6. Pin PocketFiles to the toolbar if desired, then open it.
7. Select **Connect folder**, choose a folder, and grant the requested access.

The manifest specifies Chrome 116 or later. After changing extension files, return to the extensions page and select **Reload** to load the changes.

## Project files

| File or folder | Purpose |
|---|---|
| `manifest.json` | Manifest V3 configuration, browser version requirement, extension entry points, and permissions. |
| `sidepanel.html` | Markup for the PocketFiles side panel. |
| `sidepanel.css` | Layout, themes, and component styling. |
| `sidepanel.js` | Folder access, indexing coordination, search, navigation, previews, file actions, and local preferences. |
| `index-db.js` | Versioned IndexedDB storage for folder handles, persistent entry metadata, and index state. |
| `indexer.js` | Immediate-child directory discovery, metadata freshness helpers, and stale-entry cleanup for the discovered surface. |
| `search-worker.js` | Lazily initialized trigram search index with substring verification and short-query fallback. |
| `list-utils.js` | Directory-child indexing and list/grid virtualization calculations. |
| `selection-utils.js` | Visible-item selection summaries, select-all behavior, and individual selection toggles. |
| `background.js` | Configures the side panel to open from the extension toolbar action. |
| `zip.js` | ZIP archive creation and extraction support. |
| `icons/` | Extension icons and the project logo. |
| `sample-files/` | Example files and folders for testing. |
| `native-host/` | Optional Desktop Bridge, platform installers, and native-host documentation. |
| `guide.md` | Installation, Desktop Bridge setup, and troubleshooting. |
| `contribution.md` | Feedback and contribution guidelines under the project license. |
| `security.md` | Security model and vulnerability reporting instructions. |
| `CHANGELOG.md` | Summary of documented features and project changes. |
| `LICENSE.txt` | License terms for the project. |

## Privacy and security notes

PocketFiles requests the `storage`, `sidePanel`, and `nativeMessaging` extension permissions. It does not declare website host permissions. Folder access is granted through the browser's folder picker; PocketFiles stores the selected folder handle and a metadata-only index in IndexedDB. The index does not contain file contents. Preferences remain in extension-local storage.

The Desktop Bridge is optional. It communicates with the extension through Chromium Native Messaging and does not use the network. The extension and bridge process file operations locally. Review [`security.md`](security.md) before connecting folders or installing the bridge.

## License

See [`LICENSE.txt`](LICENSE.txt) for the project's source-available license terms. Review the license before modifying, redistributing, or using the software commercially.
