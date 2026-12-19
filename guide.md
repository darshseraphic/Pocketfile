# PocketFiles User Guide

This guide explains how to install PocketFiles, connect folders, use each visible feature, understand the two filesystem providers, and troubleshoot common problems.

- [Install the extension](#1-install-the-extension)
- [Install the Windows Native Host](#2-install-the-windows-native-host)
- [Connect and switch folders](#3-connect-and-switch-folders)
- [Understand the interface](#4-understand-the-interface)
- [Browse folders](#5-browse-folders)
- [Search](#6-search)
- [Select and organize items](#7-select-and-organize-items)
- [Preview, open, run, and save files](#8-preview-open-run-and-save-files)
- [Copy and paste](#9-copy-and-paste)
- [Create and extract ZIP archives](#10-create-and-extract-zip-archives)
- [Add files by drag and drop](#11-add-files-by-drag-and-drop)
- [Keyboard shortcuts and appearance](#12-keyboard-shortcuts-and-appearance)
- [Data, storage, and permissions](#13-data-storage-and-permissions)
- [Troubleshooting](#14-troubleshooting)
- [Uninstall](#15-uninstall)

## 1. Install the extension

PocketFiles is distributed as an unpacked Chromium extension in this repository. Chrome and Edge require a one-time user confirmation to load a local unpacked extension.

1. Download the latest `PocketFiles-<version>-Windows.zip` asset from the [GitHub Releases page](https://github.com/darshseraphic/Pocketfile/releases) and extract it to a stable folder. You do not need to clone the repository.
2. Double-click `Start.bat` and choose Chrome or Edge.
3. Follow the verbose prerequisite checks. For normal releases, setup uses a self-contained precompiled Native Host; it does not install the .NET SDK, NuGet, Node.js, or Git. If the selected browser is not installed and `winget` is available, setup can offer to install it.
4. When asked, confirm that Developer mode is enabled. Setup displays the correct address (`chrome://extensions/` for Chrome or `edge://extensions/` for Edge), but **does not open the browser automatically**. Open that address yourself.
5. Confirm that the PocketFiles ZIP is extracted to the folder shown in the setup window.
6. On the extensions page, enable **Developer mode**, click **Load unpacked**, and select the extracted PocketFiles folder containing `manifest.json`. Return to the setup window.
7. Enter the 32-character Extension ID shown on the PocketFiles extension card. Setup validates its format and compares it with the browser profile entry (Preferences or Secure Preferences) for the exact folder. If the ID is wrong or cannot be verified, setup explains why and asks you to enter it again. Custom browser User Data folders can be supplied if you use a non-default profile.
8. Setup downloads the version-matched precompiled Native Host, verifies its SHA-256 checksum and signature status, and registers it for the current Windows user.
9. Return to the browser extensions page yourself, click **Reload** on PocketFiles, and open its side panel.
### Why is one browser step still required?

A locally distributed unpacked extension must be approved by the browser user through Developer mode and **Load unpacked**. A generic local setup script cannot silently install a normal consumer Chrome/Edge extension. A one-click browser install requires publishing through the Chrome Web Store or using a managed enterprise deployment policy. See the [Chrome distribution guide](https://developer.chrome.com/docs/extensions/how-to/distribute).

## 2. Install the Windows Native Host

The Native Host is installed automatically by `Start.bat` after the extension is loaded.

### Requirements for normal users

- Windows 10/11, 64-bit.
- Chrome or Microsoft Edge.
- Internet access during first setup to download the version-matched precompiled Native Host and checksum from the PocketFiles GitHub Release.

You do **not** need Git, Node.js, the .NET SDK, or NuGet for a published release. The host is precompiled and self-contained by the Windows GitHub Actions release workflow.

### What Start.bat does

1. Checks 64-bit Windows, PowerShell, ZIP extraction, Registry access, HTTPS/TLS, and the selected browser. If the browser is missing, setup can offer installation through `winget`.
2. Prints the selected extensions-page URL and asks you to confirm Developer mode. It never opens Chrome or Edge automatically.
3. Asks you to confirm that the PocketFiles release ZIP has been extracted to the displayed project folder.
4. Displays the exact **Load unpacked** instructions and waits for your confirmation.
5. Prompts for the Extension ID, validates its 32-character Chromium format, and verifies that the ID belongs to the extension loaded from the exact project path. Wrong or unverified IDs are rejected and requested again.
6. Downloads `PocketFiles.NativeHost-win-x64.zip` and its `.sha256` checksum from the release tag matching `manifest.json`.
7. Verifies the ZIP checksum before extracting or registering the host.
8. Verifies the executable Authenticode signature. A valid trusted signature is accepted; if the executable is unsigned, setup asks for explicit confirmation; an invalid or untrusted signature is rejected.
9. Installs the executable into a unique release directory, writes the Native Messaging manifest, and registers the host under the current user's registry hive.
10. Preserves the previous registration if the update fails.

The installer runs per-user and normally does not require administrator privileges. It never permanently changes the PowerShell execution policy. If Authenticode signing has not been configured for that release, setup warns that the publisher is unverified, confirms the SHA-256 checksum over HTTPS, and asks before continuing. A present-but-invalid or untrusted signature stops installation.

For Edge, run `Start.bat Edge`; for Chrome, run `Start.bat Chrome`. The setup output is verbose so dependency checks and installer decisions are visible.

### Developer source build (optional)

Contributors who need to build the host from source require the .NET 10 SDK, Windows PowerShell 5.1 or PowerShell 7, and internet access for NuGet restore:

```powershell
.\native-host\windows\Install-NativeHost.ps1 -ExtensionId YOUR_EXTENSION_ID -Browser Chrome -BuildFromSource
```

This source-build path is for development and CI. It is not required for a normal published release installation.

### Confirm that the host is connected

After setup, reload PocketFiles in the browser. The connection indicator should show Windows connected after the native handshake succeeds. Click **Connect folder** and select a folder in the Windows folder picker. The selected directory is registered as an approved root for the current Windows user.

The root list is stored at:

```text
%LOCALAPPDATA%\PocketFiles\native-roots.json
```

PocketFiles stores the active root ID in browser extension storage. It does not store a duplicate Windows file catalogue in IndexedDB.

## 3. Connect and switch folders

### Windows native folder

1. Click **Connect folder**.
2. Choose a folder in the Windows folder picker.
3. Confirm the selected folder if Windows asks you to approve it.
4. PocketFiles displays that folder's immediate contents.

Use **Change** or **Change folder** to select a different approved folder. The host can also list and remove registered roots through its Native Messaging operations; root selection in the UI is the normal way to add another folder.

### Browser-managed folder

Click **Use browser picker** to deliberately use the browser File System Access API. Select a folder and approve access when the browser prompts you.

This button is separate from the native folder action because Chromium requires the browser folder picker to be opened directly from a user gesture. PocketFiles does not defer the browser picker until after an asynchronous Native Messaging request.

### Reconnect a browser folder

Browser permissions can expire or be revoked between sessions. If PocketFiles displays **Reconnect folder**, click it and grant access again. If the handle is no longer valid, use **Change folder** or **Use browser picker** to choose another folder.

### Switching providers

- **Windows native mode** is selected when the native host connects and a Windows root is active.
- **Browser mode** is selected when you use the browser picker or restore a saved browser folder while native mode is unavailable.
- Switching providers changes the active data source. Favorites and Recents are stored separately for each provider.

The Windows side panel hides the browser-only **Recent**, **Favorites**, and **Discover / Entire folder** view controls. Windows-native browsing and search operate against the current approved root.

## 4. Understand the interface

| Control | What it does |
|---|---|
| Connection indicator | Shows whether PocketFiles has an active folder/provider connection. |
| Full-screen workspace button (beside the theme button) | Opens PocketFiles in a dedicated full-screen app-style window. In that window, the same button returns to the originating browser side panel. |
| **Connect folder** | Opens the Windows-native folder picker when the host is available. |
| **Change** | Opens folder selection for a different Windows root or reconnects a folder when permission is needed. |
| **Use browser picker** | Opens the browser's folder picker directly from the click action. |
| Search box | Searches within the active provider and approved/connected folder. Press `/` to focus it. |
| **Names / Names + content** | Selects the Windows Search mode in native Windows mode. |
| **Discover / Entire folder** | Selects the browser-mode search scope. |
| **All files / Recent / Favorites** | Browser-mode views. Recent and Favorites are based on local PocketFiles activity and saved stars. |
| Breadcrumbs | Shows the current path. Click an ancestor to navigate to it. |
| **Up** | Moves to the parent directory. It is disabled at the root and in search/special views. |
| **Refresh** | Requests the current directory again. In browser mode it refreshes the indexed directory surface; in native mode it starts a fresh native directory listing. |
| Layout button | Switches between list and grid layout. |
| Row star | Adds or removes that item from Favorites for the active provider. |
| Item checkbox | Adds or removes the item from the current multi-selection. |
| **New folder** | Creates a directory inside the current Windows-native folder. |
| **Paste** | Copies file paths from the Windows file clipboard into the current Windows-native folder. |
| Footer/status | Shows connection, loading, search, and file-operation status messages. |

### Full-screen Explorer workspace

The full-screen workspace follows the supplied Explorer-style layout:

- **Tabs:** New tab opens the connected root in another tab. Tabs keep their own path, search query, view, sort order, and Back/Forward history while sharing the currently connected root. Use the close control or `Ctrl+W` to close a tab; `Ctrl+T` creates one.
- **Navigation row:** Back and Forward follow the active tab's folder history. Up opens the parent folder. Refresh requests the current directory again. Breadcrumbs navigate to a visible ancestor. `Alt+Left` and `Alt+Right` follow Back and Forward.
- **Search:** The same provider-specific search control is used as in the compact panel. Windows mode shows Names and Names + content; browser mode shows Discover and Entire folder.
- **Left sidebar:** Shows provider-supported quick-access views and a folder tree rooted at the connected folder. Expand a folder to request its immediate child directories from the active provider. The tree does not invent drive letters or sample folders, and it does not recursively scan the whole root at startup.
- **Details view:** Shows real file/folder names, modification date and time, type, and file size. Select a column heading to sort the currently loaded records; click it again to reverse the order. More results continue to arrive through the provider's pagination. Folder aggregate size is left blank rather than recursively scanning the folder.
- **Preview pane:** Choose Preview to display content for supported files. Windows mode reads through the Native Host; browser mode reads through the selected folder handle. Unsupported and oversized files show an explanatory message.
- **Toolbar and status:** Existing connect, create-folder, paste, layout, selection, and file-operation controls are moved into the workspace toolbar, not reimplemented as separate demo actions. The footer continues to report live application status.

The design reference is a visual guide only. Its sample names, dates, and file contents are not part of PocketFiles. The workspace is populated from real Windows or browser-provider directory entries and metadata.

## 5. Browse folders

### Open a folder or file

- Click a folder row to open that directory.
- In Windows mode, click a file row to open its PocketFiles preview; use the selection toolbar's **Open** action to launch it in Windows.
- In browser mode, click a file row to open its preview.

### Navigate back

Use the breadcrumb path or the **Up** button. The **Up** button returns to the parent folder and is disabled at the approved/connected root.

### Progressive loading and scrolling

PocketFiles does not need to load every directory entry into the DOM at once.

- The list initially requests a page of entries.
- Scroll near the loaded end to request another page.
- Virtualized rendering mounts only the visible rows (plus a small buffer).
- Windows native mode uses short-lived cursor sessions managed by the native host. A cursor expires after 15 minutes without activity; refreshing or reopening the directory creates a new listing.
- Browser mode requests pages from its IndexedDB catalogue.

A large directory can therefore take several scrolls to display completely. PocketFiles applies safety limits to unusually large or linked directory trees.

## 6. Search

### Windows native search

The Windows search bar sends queries to the local Windows Search `SystemIndex` service. Search is scoped recursively to the active approved root; it does not search the entire PC or unrelated roots.

Two buttons control the search:

**Names**
- Searches indexed file names and item display names.
- For filename-like queries (for example, `project.nuget.cache`) and zero-result queries, PocketFiles also checks the approved folder with a bounded live filename scan.
- The live scan can find file names in locations that Windows Search has not indexed, including build folders such as `obj` and `bin`.

**Names + content**
- Searches indexed names and indexed file content where Windows Search has a suitable file-type filter and has indexed that content.
- It cannot discover content in excluded/unindexed locations or file types without an installed content filter.
- The live filename fallback does not inspect file contents.

Windows Search results are returned in pages of up to 100 and each query is capped at 5,000 results. The live filename fallback stops after 500,000 inspected entries or 30 seconds, whichever occurs first. If a safety limit is reached, PocketFiles marks the result as partial. Narrow the folder or query to search a smaller scope.

Typing a new query requests a new search and asks the native host to cancel the previous one. Cancellation is best-effort; the current provider may finish a connection/setup step before it observes cancellation.

### Browser folder search

Browser mode uses the Discover / Entire folder scope button:

- **Discover** searches paths already present in PocketFiles' local catalogue. Normal browsing discovers the immediate children of folders you open.
- **Entire folder** explicitly traverses nested folders before searching. This can take time in a large tree. Use the **Cancel** button in the scan status area to stop the traversal. Successfully discovered entries remain in the browser catalogue.

Browser search matches discovered file/folder names and relative paths. It does not search inside file contents. The browser search worker restores its path index from IndexedDB in bounded batches and uses a local substring/trigram search index.

### Search examples

| Goal | Windows native mode | Browser mode |
|---|---|---|
| Find a full file name | Search in **Names**; the live filename fallback may check unindexed locations. | Search **Discover**, or choose **Entire folder** to find undiscovered nested files. |
| Find a phrase inside a document | Use **Names + content** if Windows indexes that file type and location. | Not supported. |
| Search nested folders | Windows Search searches recursively within the active root; filename fallback is bounded. | Use **Entire folder** to discover nested paths. |

## 7. Select and organize items

### Multi-selection

1. Select an item's checkbox to start a selection.
2. Select additional checkboxes to add more files/folders.
3. While selection is active, clicking a row toggles that item's selection rather than opening it.
4. Use the master checkbox to select or clear the items represented by the current list selection; in native mode it applies to the loaded page, and in browser directory mode it can apply to all indexed direct children of the current directory.
5. Click the **X** / clear-selection button to leave selection mode.

The available actions depend on provider, selection count, item types, and native-host capabilities.

### Favorites and Recent

- Click the star on a row to add or remove it from Favorites.
- Browser mode provides **Recent** and **Favorites** views. Recent entries are created when you preview or download files and are retained locally (up to 20 entries).
- Favorites and Recents are provider-scoped. A browser favorite is not automatically the same as a Windows-native favorite after the one-time migration from older shared settings.

### Native file-management actions

These actions appear in the selection toolbar when Windows native mode is active and the selection is appropriate:

| Action | How it works | Important notes |
|---|---|---|
| **Open** | Opens the selected item with its Windows file association. | One item at a time. Folders can be opened through normal navigation or File Explorer. |
| **Run in Windows** | Launches an approved `.exe`, `.com`, `.scr`, `.bat`, or `.cmd` file using the Windows Shell `open` verb. | Requires an in-app confirmation. No custom arguments or elevation request are sent. Windows may show UAC if the program requires it. Do not run files you do not trust. |
| **Properties** | Requests current metadata from Windows. | Shows location, item type, size, modified time, extension/content type where available, hidden/read-only state, and reparse-point state. |
| **Rename** | Renames one selected item. | Enter a new leaf name, not a full path. Existing destinations are not overwritten. |
| **Move to folder** | Moves selected items to a destination folder inside the active approved root. | Enter a root-relative path such as `Documents/Archive`. Leave it empty to move to the root. Existing destinations are not overwritten. Overlapping parent/child selections and moving a folder into itself are rejected. |
| **Move to Recycle Bin** | Sends selected items to the Windows Recycle Bin. | PocketFiles asks for confirmation. This is not a permanent-delete action. Partial failures are reported. |
| **Reveal** | Opens File Explorer and highlights the selected file, or opens a selected directory. | Requires one selected item. |
| **Copy** | Publishes selected paths to the Windows file clipboard (`CF_HDROP`). | Up to 500 selected paths. Paste in File Explorer with Ctrl+V. |
| **Create ZIP** | Creates an archive directly under the active approved root, using a unique output name. | Up to 500 selected top-level paths and 100,000 archive entries. Reparse points are skipped. |
| **Extract** | Extracts a selected ZIP into a new unique subfolder. | Up to 20,000 entries and 1 GiB expanded data. Unsafe paths, links, reserved Windows names, and overwrites are rejected. |

### Create a folder

Click the folder-plus icon beside Refresh. Enter a folder name. The new folder is created inside the current Windows-native directory. Invalid Windows path names and existing names are rejected.

### Move and rename behavior

- Rename accepts one item and a new name only.
- Move accepts multiple items and a root-relative destination path.
- Neither operation overwrites an existing destination.
- Multi-item move prevalidates targets and attempts rollback if a later item fails; a rollback failure may still require manual inspection.
- A directory cannot be moved into itself or into one of its descendants.

## 8. Preview, open, run, and save files

### Preview

Click a file row to open the preview dialog.

- Images and PDFs can be previewed up to 40 MiB.
- Common text types (TXT, Markdown, JSON, CSV, JavaScript, TypeScript, CSS, HTML, XML, LOG, YAML) can be previewed up to 2 MiB.
- Other types may show metadata without an inline preview.
- Native reads are requested in chunks no larger than 480 KiB per native response.

The preview dialog provides **Download file**. In Windows mode it also provides **Open in Windows**; for supported executable/command-script types this invokes the confirmation-protected Run flow.

### Open in Windows

Select one item and choose **Open** in the selection toolbar, or use **Open in Windows** from the native preview. Windows chooses the registered application for that file type. PocketFiles does not choose or install the associated application.

### Run in Windows

Run is separate from Open and available only for `.exe`, `.com`, `.scr`, `.bat`, and `.cmd`. PocketFiles asks for confirmation before requesting Windows to launch the selected item. It sends no arbitrary command line or arguments and does not request administrator elevation. A program may still request UAC according to its own manifest or behavior.

### Save / Download

- Select one file and use the download/save action to save a copy through the browser download flow.
- If multiple items or a folder are selected, the save action routes to ZIP creation instead of attempting to download a directory directly.
- Native file reads/downloads are limited to 256 MiB per file operation.

## 9. Copy and paste

### PocketFiles to File Explorer

1. In Windows native mode, select one or more files/folders.
2. Click **Copy** or press Ctrl+C.
3. Open a destination in File Explorer and press Ctrl+V.

PocketFiles publishes Windows' file-list clipboard format (`CF_HDROP`) with a copy effect. It does not copy file contents into the browser clipboard as text.

### File Explorer to PocketFiles

1. In File Explorer, select files/folders and press Ctrl+C.
2. In PocketFiles, open the destination folder inside the approved root.
3. Focus the file list (not a search box or text input).
4. Press Ctrl+V or click the Paste toolbar button.

Paste copies files into the current folder; it does not move or delete the originals. Cut operations are rejected. It never overwrites an existing destination. The native paste handler accepts up to 100 top-level clipboard items, 100,000 filesystem entries, and 10 GiB of copied data; it rejects reparse-point/device paths and overlapping selections.

### Pasting into a website

A website must implement a file-aware paste or drop target and the browser must permit file clipboard data there. A normal text field, search box, or address bar accepts text, not a file list. PocketFiles cannot force a website to accept file pastes.

## 10. Create and extract ZIP archives

### Windows native mode

- Select one or more files/folders and choose **Create ZIP**. The archive is created in the current folder with a unique name.
- Select one ZIP file and choose **Extract**. The archive is extracted into a new uniquely named folder beside the ZIP (or in the current folder path provided to the operation).
- Creation skips reparse-point entries and is limited to 100,000 entries.
- Extraction is limited to 20,000 entries and 1 GiB of expanded data. It rejects absolute/traversal paths, symbolic links/reparse points, reserved Windows device names, and overwrites. If extraction fails, PocketFiles attempts to remove the new extraction folder.

### Browser folder mode

Browser mode uses the bundled ZIP helper. It supports ZIP Store and Deflate entries for reading and uses browser compression support when available for creation. Encrypted archives and ZIP64 are not supported by the bundled browser reader. Browser extraction may ask before replacing an existing file.

## 11. Add files by drag and drop

Drag files from File Explorer or another application and drop them onto the current PocketFiles directory.

In Windows native mode:

- Up to 100 files can be dropped in one batch.
- Each file is limited to 256 MiB.
- The extension sends data in chunks of up to 320 KiB.
- The native host stages each file as a temporary file in the destination directory, then renames it into place after the full transfer completes.
- If a name already exists, PocketFiles chooses an available numbered name rather than overwriting it.

In browser mode, dropped files are written through the browser directory handle. The browser must still have write permission for the connected folder.

The drop target is for adding external files into the current folder. Dragging an item row from PocketFiles is not a native move/copy action.

## 12. Keyboard shortcuts and appearance

| Shortcut | Action | Availability |
|---|---|---|
| `/` | Focus the search box. | Both providers, unless focus is already in a text field. |
| `Escape` | Clear the current search when the preview dialog is closed. | Both providers. |
| `Ctrl+C` / `Cmd+C` | Copy selected items to the Windows file clipboard. | Windows native mode only, with an active selection and no editable field/dialog focused. |
| `Ctrl+V` / `Cmd+V` | Import file-list clipboard contents into the current folder. | Windows native mode only, outside editable fields/dialogs. |

The theme button switches between light and dark. The default follows the operating system's preferred color scheme. The selected preference is stored locally.

### Full-screen workspace

1. Open PocketFiles in the browser side panel.
2. Connect a folder if one is not already connected.
3. Navigate to the folder you want to work in and enter any search text you want to keep.
4. Click the expand button immediately beside the theme button.
5. PocketFiles opens a dedicated, full-screen browser app window without the tab strip or address bar. It uses a desktop-style layout with a left navigation rail, a wide search field, and an expanded file list.
6. The active provider, connected root, current relative folder, search query, and view are carried into the new workspace. The workspace opens in Details/list layout by default; use its layout button to switch to grid view. File access still uses the same Windows Native Host or browser folder provider; the full-screen window does not grant extra filesystem permissions.
7. Click the top-right return button to reopen PocketFiles in the original browser side panel. After returning, the side panel refreshes its current folder and synchronizes the theme preference.

The full-screen workspace uses an Explorer-inspired shell with a top tab strip, Back/Forward/Up/Refresh controls, a breadcrumb address bar, search, a command toolbar, a left Quick access/navigation rail, and the current folder contents. You can open several tabs; each tab retains its own folder path, view, search query, and navigation history while using the same connected provider root. Use Ctrl+T to open a tab, Ctrl+W to close the current tab (when more than one is open), Alt+Left to go back, and Alt+Right to go forward. The optional Preview button opens a right-hand pane; selecting a file in the main pane loads its real content through the active provider when the file type and size are supported. The preview pane does not use sample/demo records. The folder tree shows only real subfolders under the selected root; it does not invent This PC drives or enumerate unrelated locations.

The full-screen workspace is a Chrome-managed extension window, not a separately installed Windows application. If the original browser window has been closed or the side panel cannot be reopened, the return button exits immersive full screen into a maximized app window; close it with `Alt+F4` when finished. `Escape`/`F11` behavior is controlled by the browser and may exit its fullscreen presentation independently.

The layout button toggles Details/list and large-icon grid presentation. Grid mode uses the Explorer-style blue folder, green archive, and extension-labeled document artwork from the supplied visual reference. Names and icons are rendered from real records returned by the active provider; the visual reference contributes only artwork and layout, not sample files or metadata. Selection, Favorites, preview/open behavior, browser downloads, and virtualized pagination remain available. Switching layouts changes presentation only; it does not move or alter files.

#### Explorer-style folder navigation and Details view

In the full-screen workspace, the left navigation rail contains the Library shortcuts (All files, Recent, and Favorites) and a **Folders** tree for the connected folder. The connected folder is the tree root. Use the small arrow beside a folder to expand or collapse it. Expanding a folder loads only that folder's immediate subfolders; PocketFiles does not recursively enumerate the whole tree in advance. If a directory has more entries than one native page, choose **Show more folders…** to continue loading its folder list. Files are shown in the main pane, not as nodes in the folder tree.

Select a folder name in the tree to open it in the main pane. The tree expands the active path as you navigate through the file list, breadcrumbs, or Up button. A folder that cannot be read displays a Retry action. Reparse points (such as junctions and symbolic links) are not followed by the tree.

The default workspace list is the **Details** layout. Details mode also applies while viewing Recent and Favorites. The displayed names, modification timestamps, file types, and file sizes come from the connected filesystem or saved provider records; no example filenames or hard-coded demonstration data are used. Its columns are:

- **Name** — file or folder name and icon.
- **Date modified** — the local date and time reported by the active filesystem provider.
- **Type** — “File folder” for directories, or the file extension/type for files.
- **Size** — the size of files, formatted in B, KB, MB, or GB. Folder rows leave Size blank, as Windows Explorer's ordinary Details view does not calculate recursive folder sizes while listing a directory.

Use the layout button in the file toolbar to switch to the tile/grid view. Grid cards display large folder, archive, or file artwork with the real item name underneath. Hover or focus a card to reveal selection and item actions; on touch devices these controls remain visible. Returning to list layout restores the Details columns. The same grid presentation is available in the compact side panel, with the number of columns adapting to its narrower width.


## 13. Data, storage, and permissions


### Windows native mode

- The native host runs as the current Windows user and does not normally require administrator privileges.
- Approved root paths are stored in `%LOCALAPPDATA%\PocketFiles\native-roots.json`.
- The extension remembers the active root ID in extension-local storage.
- Directory listings, metadata, file content reads, and operations are requested from Windows as needed.
- No Windows file catalogue is built in PocketFiles IndexedDB.
- Windows Search queries remain local and are scoped to the active approved root.

### Browser folder mode

- Browser-managed directory handles and discovered records are stored in IndexedDB.
- The browser catalogue stores file/folder names, relative paths, types, and handles, not a second copy of the files' contents.
- The database schema v5 migration preserves older handles, catalogue rows, and metadata. It copies legacy browser root keys to provider-specific keys when needed and does not clear the existing catalogue.

### Shared preferences

Theme, provider-scoped Favorites, and provider-scoped Recents are kept in browser extension storage. Legacy shared Favorite/Recent lists are copied into both provider scopes once because older versions did not identify which provider created them.

The extension does not declare website host permissions. The native host makes no network requests at runtime. Normal setup downloads the precompiled host and checksum over HTTPS; NuGet is used only for developer source builds and CI.

## 14. Troubleshooting

### Full-screen workspace

**The full-screen button does nothing or the app window does not open.**
- Confirm that PocketFiles is loaded as an unpacked Manifest V3 extension in a supported desktop Chrome/Edge version.
- Reload the extension from `chrome://extensions` (or `edge://extensions`) and try again.
- Check the extension page's DevTools console for a `chrome.windows.create` error. The full-screen view uses the browser's extension-window API; it does not require rebuilding or reinstalling the C# Native Host.

**The full-screen workspace opens at the connected root instead of the folder I was viewing.**
- The workspace restores the path only when that relative folder still exists and can be reached through the active provider. If it was moved or removed, PocketFiles safely opens the connected root instead.

**The return button cannot reopen the side panel.**
- Keep the original Chrome/Edge window open while using the full-screen workspace.
- If the original window is no longer available, the button leaves the workspace in a maximized app window. Close that window with `Alt+F4`, then reopen PocketFiles from the browser extension action.

### Installation and connection

**PocketFiles does not appear on the extensions page.**

- Make sure you selected the project root containing `manifest.json` when you clicked **Load unpacked**.
- Keep the extracted project folder in a stable location.
- Run `Start.bat` again from that same folder after the extension is loaded.

**The Extension ID is rejected or cannot be verified.**

- Confirm PocketFiles was loaded unpacked from the exact folder printed by `Start.bat` (the folder containing `manifest.json`).
- Check that you selected the same browser where PocketFiles is loaded.
- Enter the ID shown on the PocketFiles extension card. It must contain exactly 32 characters using only letters `a` through `p`.
- If you use a non-default browser profile, provide its User Data folder when setup asks for it.
- If the browser profile file cannot be read while the browser is running, copy the ID first, close the browser completely, and enter the ID again so setup can re-read the saved profile.
- Setup will not register an unverified ID; correct the folder/profile selection and retry.

**The precompiled host download or checksum verification fails.**

- Check internet access and retry `Start.bat`.
- Confirm that the GitHub Release tag matches the `version` in `manifest.json`.
- Confirm the release contains both `PocketFiles.NativeHost-win-x64.zip` and `PocketFiles.NativeHost-win-x64.zip.sha256`.
- Do not bypass a checksum mismatch. Download the release again or report the release asset issue.
- A .NET 10 SDK is needed only for a developer source build, not for normal installation.

**PocketFiles says the Windows host is unavailable or does not connect.**

1. Confirm you installed the host for the same browser in which PocketFiles is loaded.
2. Re-run `Start.bat` from the same project folder and select that browser.
3. Confirm the generated manifest exists at `native-host/windows/pocketfiles-native-host.json` and that its `path` points to an existing `PocketFiles.NativeHost.exe` under `publish/releases/`.
4. Reload PocketFiles at the browser extensions page. If the extension was already open, close and reopen the side panel.

**The extension ID changed after moving the project.**

The Native Messaging manifest allowlists one exact extension ID. Keep the unpacked project at its loaded path. If you intentionally move it, load it again from the new path and re-run `Start.bat` so the native host registration is updated.

**The folder picker does not appear.**

- Make sure the Windows host is connected before choosing a Windows folder.
- Click **Connect folder** or **Change** to invoke the native picker.
- If native selection is unavailable, click **Use browser picker** directly. The browser picker must be opened from a direct click; an asynchronous fallback can cause a Chromium `DOMException` because the user gesture is no longer active.
- Check whether the dialog opened behind another window or on another display. Use Alt+Tab to locate it.

**Windows blocks the downloaded host or displays an unknown-publisher warning.**

- Confirm the archive came from the official PocketFiles GitHub Release and that the SHA-256 checksum passed.
- The release is Authenticode-signed only when the maintainer has configured a valid code-signing certificate in GitHub Actions. If signing is not configured, Windows may identify the publisher as unknown. A checksum verifies file integrity but does not establish publisher identity.
- Do not run a file whose checksum fails or whose source you do not trust.

### Browsing and file operations

**Chrome reports “An invalid form control with name='' is not focusable” when I confirm an action.**

- Update/reload PocketFiles to version 1.3.1 or later from `chrome://extensions` (or `edge://extensions`).
- This was caused by the reusable confirmation dialog keeping its required text field active while hiding it for actions that do not need text input, such as Run confirmation or Move to Recycle Bin.
- Version 1.3.1 disables that field while it is hidden and keeps normal required-field validation for visible inputs such as Create folder and Rename.
- No Native Host reinstall is needed for this fix; reload the extension after updating its files.


**PocketFiles cannot list a selected folder.**

- Confirm the folder still exists and the drive is connected.
- Use Refresh or select the folder again.
- Check whether Windows denies access to that location.
- Try a smaller folder. A single native directory is capped at 100,000 visible entries; each page examines a bounded number of raw entries.
- A directory cursor expires after 15 minutes without activity. Reopen or refresh the directory to start a new cursor.

**A child directory or linked folder will not open.**

Native mode deliberately does not traverse child symbolic links, junctions, or other reparse-point directories. This is a security boundary, not an indexing failure. Choose the target folder itself as an approved root if you need to browse it.

**Rename or Move reports that the destination exists.**

These operations do not overwrite existing files or folders. Choose a different name or destination. For Move, use a path relative to the approved root, such as `Documents/Archive`.

**Delete did not remove an item.**

PocketFiles sends items to the Recycle Bin. Windows may refuse items that are locked, protected, or inaccessible. The UI reports partial failure; close applications using the item or check its permissions, then retry.

**A dropped file was not added.**

- Confirm Windows native mode is connected and a destination folder is open.
- Drop no more than 100 files at once.
- Each file must be 256 MiB or smaller.
- Check destination permissions and available disk space.
- If a transfer was interrupted, refresh the directory. Incomplete temporary uploads are cleaned up on cancellation/failure where possible.

### Search

**A filename does not appear in Windows search.**

- Select **Names** and search for the complete or distinctive filename, such as `project.nuget.cache`.
- Filename-like and zero-hit queries can invoke the live filesystem fallback, even if Windows Search has not indexed the folder.
- The fallback scans at most 500,000 entries or 30 seconds. If it reports a partial scan, choose a narrower root or more specific query.
- Confirm the file is inside the active approved root, not just somewhere else on the PC.

**Names work but Names + content does not find a document.**

Windows must index that folder and the selected file type must have a suitable content filter. Check Windows indexing options and the file-type content-indexing setting. PocketFiles' live fallback searches names only; it does not read every file to search content.

**Search results appear incomplete.**

A native query returns at most 5,000 results. Windows Search only knows about indexed content, and the live filename fallback is bounded by 500,000 entries or 30 seconds. Narrow the folder or query. Browser mode's Discover scope only searches already-discovered paths; use Entire folder to discover nested folders first.

### Clipboard and ZIP

**Copy from PocketFiles does not paste into File Explorer.**

- Confirm Windows native mode is active and at least one item is selected.
- Use the PocketFiles **Copy** action or Ctrl+C, then paste into a File Explorer folder with Ctrl+V.
- Retry with a single ordinary file to isolate selection or path issues.
- Check that the source item still exists and is inside the active approved root.

**Paste from File Explorer into PocketFiles does not work.**

- Copy with Ctrl+C in File Explorer; Cut is not supported.
- Open the destination folder in PocketFiles and focus the file list, not the search input.
- Use Ctrl+V or the Paste toolbar button.
- The clipboard must contain file-list data (`CF_HDROP`), not text. Existing destinations are never overwritten.

**Pasting files into a website does not work.**

The website must expose a file-aware paste/drop area. Text boxes and address bars do not accept file lists. Use the site's file picker if it does not support file paste.

**ZIP creation or extraction fails.**

- Confirm the archive and selected items are accessible and inside the approved root.
- Native extraction supports archives readable by .NET `ZipArchive`; encrypted archives may fail.
- Native extraction rejects links, unsafe paths, reserved Windows device names, and existing destinations. It is limited to 20,000 entries and 1 GiB expanded data.
- Browser ZIP reading supports Store and Deflate entries; encrypted archives and ZIP64 are not supported by the bundled browser reader.
- If the archive is corrupted or truncated, create or obtain a valid ZIP and retry.

### Browser mode

**The browser asks for permission again.**

Click **Reconnect folder** and grant access. If permission cannot be restored, select a folder again with **Use browser picker**.

**Discover search cannot find a nested item.**

Discover searches only known catalogue entries. Switch to **Entire folder** to scan nested directories, or open the containing folder normally to discover its immediate children.

**Entire folder scan takes a long time.**

This action intentionally traverses nested folders. Use **Cancel** in the progress indicator to stop. Successfully discovered entries remain in the catalogue. Choose a smaller root if you routinely need whole-tree discovery.

**The side panel does not update after replacing project files.**

Open the browser extensions page and click **Reload** on PocketFiles, then close and reopen the side panel. If the native C# host changed, run `Start.bat` first so the browser connects to the matching host build.

## 15. Uninstall

### Remove the Windows Native Host registration

Open PowerShell in `native-host/windows/` and run:

```powershell
.\Uninstall-NativeHost.ps1 -Browser Chrome
```

Use `-Browser Edge` for Edge. This removes the selected browser's Native Messaging registry entry. It intentionally leaves the published native-host files and approved-root list in place.

To remove saved approved roots as well, delete:

```text
%LOCALAPPDATA%\PocketFiles
```

Only do this if you want to remove all PocketFiles native root registrations and their local state.

### Remove the browser extension

1. Open `chrome://extensions` or `edge://extensions`.
2. Find PocketFiles and select **Remove**.
3. If you also want to remove browser-mode catalogue data, clear the extension's site/storage data using the browser's extension data controls. The native root file under `%LOCALAPPDATA%\PocketFiles` is separate and is not removed by removing the extension.

## More information

- [Project overview and installation](README.md)
- [Security and privacy](security.md)
- [Windows Native Host implementation notes](native-host/windows/README.md)
- [Release history](CHANGELOG.md)
- [License](LICENSE.txt)


## Workspace appearance polish (1.4.3)

- The workspace Settings placeholder now uses a compact sliders/tuning icon. The control remains disabled until a settings panel is implemented.
- Scrollable file results, the folder tree, preview content, and properties content use a slim, rounded scrollbar.
- Scrollbar thumbs stay subtle while idle and become easier to see when the pointer is over a scroll area or keyboard focus is inside it.
- Scrollbar colors adapt to the active light or dark theme. These styling changes do not alter folder pagination or virtual scrolling.

## Full-screen workspace header (1.4.2)

The full-screen workspace keeps a compact search field in the top action row beside the connection status, display-mode control, disabled Settings placeholder, and theme button. Search scope and Windows search mode controls remain in the command bar. The source side panel is closed after the dedicated workspace window opens, then reopened by the workspace return control. This transition requires Chrome 141 or newer.

Use **Refresh** to reload the active directory from the selected provider. In the full-screen workspace, Refresh also rebuilds the visible folder tree and re-runs the current search when a query is present.
