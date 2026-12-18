<div align="center">
  <img src="icons/logo.svg" alt="PocketFiles logo" width="88" height="88">
  <h1>PocketFiles</h1>
  <p><strong>A local-first file workspace in your browser side panel.</strong></p>
  <p>Browse, search, preview, organize, and transfer files from folders you explicitly connect.</p>
</div>

---

## What is PocketFiles?

PocketFiles is a Manifest V3 extension for desktop Chromium browsers. It gives you a compact file workspace in the browser side panel, with two ways to access local folders:

- **Windows native mode** connects to a small local Windows application. It uses the Windows filesystem for browsing and file operations, and Windows Search for indexed search.
- **Browser folder mode** uses the browser's File System Access API and a local IndexedDB catalogue. It is available as a fallback and can also be selected deliberately.

PocketFiles is designed around folders that you choose. It does not ask for unrestricted access to the whole computer, and it does not upload your files to a PocketFiles server.

## Why we built it

Everyday file work often means moving between a browser, File Explorer, search, previews, and separate utilities. PocketFiles brings common file-discovery and file-handling tasks into one lightweight side panel.

On Windows, the goal is not to recreate the operating system's filesystem or build another machine-wide search database. Windows already owns the filesystem and maintains its own search index. PocketFiles uses those existing services and focuses on the interface: navigating connected folders, finding items, previewing content, organizing files, and moving data between the browser and Windows.

The browser provider remains available for environments where the native host is not installed or where browser-managed folder access is preferred.

## What it can do

### Windows native mode

When the Windows Native Host is installed and a folder is approved, PocketFiles can:

- Browse the current directory directly from Windows with progressive, cursor-based loading.
- Search indexed file and folder names using Windows Search.
- Search indexed file content where Windows has indexed the location and the file type has a suitable content filter.
- Use a bounded live filesystem check for filename-like searches and zero-result searches, helping find names in locations that Windows Search has not indexed.
- Display live file properties and preview supported images, PDFs, and text files.
- Open a file with its Windows default application or reveal it in File Explorer.
- Run selected `.exe`, `.com`, `.scr`, `.bat`, and `.cmd` files after an in-app confirmation.
- Copy selected files and folders to the Windows file clipboard, and paste files copied in File Explorer into the current PocketFiles folder.
- Create folders, rename items, move items within an approved root, and send selected items to the Recycle Bin.
- Create ZIP archives, extract ZIP archives into a new folder, and add dropped files to the current folder.

Native operations run locally under the current Windows user. They are restricted to the folder roots that the user has approved, subject to the safety rules described in [Security](security.md).

### Browser folder mode

When using the browser picker, PocketFiles can:

- Browse a folder through the browser File System Access API.
- Discover the current directory or explicitly scan the entire connected folder.
- Search discovered file and folder names using a local search worker.
- Preview supported files, save files, create and extract supported ZIP archives, and add dropped files to the current folder.
- Keep browser-managed directory handles and catalogue metadata in IndexedDB so the folder can be restored when browser permissions allow it.

Browser mode searches file and folder names and relative paths; it does not search inside file contents.

### Shared interface

- List and grid layouts.
- Virtualized rendering for large directories and result sets.
- Multi-selection and per-item Favorites.
- Recent and Favorites views in browser folder mode.
- Light and dark themes, with system appearance as the default.
- A dedicated full-screen workspace that opens in a focused, app-style window with an expandable folder tree and an Explorer-style Details view showing names, modification date/time, type, and file size.

### Full-screen workspace

Use the expand button beside the theme control to open PocketFiles in a dedicated full-screen Chrome app window. The workspace removes the browser tab strip and address bar, expands the file browser to the available display area, and adds an expandable folder tree under the All files, Recent, and Favorites navigation. Selecting a folder in the tree opens that folder in the main pane; expanding a folder loads only its immediate subfolders, on demand. The default workspace layout is an Explorer-style Details view with Name, Date modified, Type, and Size columns. File sizes are shown for files; folder size is left blank in the Details list, matching Windows Explorer's normal Details behavior rather than recursively scanning each folder just to calculate an aggregate. Switch to grid layout with the layout control when preferred. Use the same top-right control to return to the originating side panel. Full-screen mode is a browser-managed extension window, not a separate installed desktop executable; press `Alt+F4` to close the workspace window if the original browser window is no longer available.

## How the Windows and browser providers differ

| Area | Windows native mode | Browser folder mode |
|---|---|---|
| Folder access | Local C# Native Messaging host | Browser File System Access API |
| Browsing | Live Windows directory enumeration | Browser directory handles and local catalogue |
| Search | Windows Search plus bounded live filename fallback | Local search worker over discovered paths |
| Content search | Available when Windows indexes the content | Not supported |
| Persistent file catalogue | Not created or consulted | IndexedDB catalogue retained |
| Native Windows actions | Open, Run, Reveal, clipboard, rename, move, Recycle Bin, native ZIP, upload | Not available; uses browser-supported actions |
| Best use | Windows desktop workflow | Browser-only fallback or deliberate browser-managed access |

Windows native mode does not load the browser indexer or open its IndexedDB catalogue at startup. Browser indexing modules are loaded only when browser folder mode is selected or restored.

## Requirements

### Browser extension

- A desktop Chromium browser with Manifest V3 side-panel support.
- Chrome 116 or later is declared as the minimum in `manifest.json`.
- The browser must support the File System Access API to use browser folder mode.

### Windows Native Host

- Windows 10 or Windows 11, 64-bit.
- Google Chrome or Microsoft Edge.
- The .NET 10 SDK on the computer that builds/installs the native host.
- Internet access during the initial `dotnet publish` restore, so NuGet can download the `System.Data.OleDb` package dependency.

The installer publishes a self-contained `win-x64` executable. A separate .NET runtime is not required to run the published host. The .NET SDK is required to build it from this source package.

## Install PocketFiles

The extension is loaded unpacked. Install it before registering the native host, because the installer needs the extension ID shown by the browser.

### 1. Get the project

Clone the repository:

```bash
git clone https://github.com/darshseraphic/Pocketfile.git
```

Or download the project archive and extract it to a folder you control. Keep that folder in place after loading it; if the browser assigns a different extension ID later, register the native host again with the new ID.

### 2. Load the extension in Chrome or Edge

1. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
2. Turn on **Developer mode**.
3. Select **Load unpacked**.
4. Choose the PocketFiles project root — the folder containing `manifest.json`, `sidepanel.html`, and `background.js`.
5. Copy the 32-character extension ID shown on the PocketFiles card.
6. Optionally pin PocketFiles to the browser toolbar, then open the side panel from the toolbar icon.

### 3. Install the Windows Native Host (Windows only)

1. Open the PocketFiles project root in File Explorer.
2. Double-click `Start.bat`.
3. Paste the extension ID copied in the previous step.
4. Select **Chrome** or **Microsoft Edge** when prompted.
5. Let the installer build and register the host. It reports the executable and manifest paths when complete.
6. Return to the browser extensions page and reload PocketFiles.

For Edge, you can also open a terminal in the project root and run:

```bat
Start.bat Edge
```

`Start.bat` uses a process-scoped PowerShell execution-policy bypass; it does not permanently change the machine's execution policy. The installer registers the Native Messaging host for the current Windows user and does not normally require administrator privileges. It publishes to a unique release directory so an executable that is still running is not overwritten. If an installation fails, it attempts to restore the previous Native Messaging registration.

### 4. Connect a folder

1. Open PocketFiles in the browser side panel.
2. Select **Connect folder**.
3. In Windows native mode, choose a folder in the Windows folder picker. The chosen folder becomes an approved root for PocketFiles.
4. PocketFiles lists the selected folder's immediate contents. Open a folder to navigate into it; scroll to request more entries.

If the native host is not installed or cannot connect, use **Use browser picker** to select a browser-managed folder instead.

### Manual native-host installation

If you prefer PowerShell, open a terminal in `native-host/windows/` and run:

```powershell
.\Install-NativeHost.ps1 -ExtensionId YOUR_32_CHARACTER_EXTENSION_ID -Browser Chrome
```

For Edge:

```powershell
.\Install-NativeHost.ps1 -ExtensionId YOUR_32_CHARACTER_EXTENSION_ID -Browser Edge
```

The extension ID must be the exact ID displayed by the browser. The Native Messaging manifest allowlists that extension ID.

## First steps

- Open a folder to browse it; use the breadcrumb or **Up** button to navigate back toward the root.
- Type in the search box to find files or folders in the active provider.
- In Windows mode, switch between **Names** and **Names + content**.
- In browser mode, switch the search scope between **Discover** and **Entire folder**.
- Select an item's checkbox to reveal actions for the current selection.
- Use the star on a row to add or remove a Favorite.
- Use the layout button to switch between list and grid views.
- Open the theme button to switch between light and dark appearance. The initial setting follows the system theme.

For the full walkthrough, action details, keyboard shortcuts, limits, and troubleshooting, read the [PocketFiles User Guide](guide.md). For native-host details, see [Windows Native Host documentation](native-host/windows/README.md).

## How local data is handled

PocketFiles is local-first:

- The extension does not declare website host permissions.
- The Windows Native Host makes no network requests at runtime. The installer may contact NuGet during the build to restore its dependency.
- Windows mode stores approved root paths for the current Windows user in `%LOCALAPPDATA%\PocketFiles\native-roots.json` and stores the active root ID in extension-local storage. It requests directory and file information from Windows as needed rather than maintaining a second persistent file catalogue.
- Browser mode stores browser-managed directory handles and discovered metadata in IndexedDB. It does not persist file contents as a catalogue.
- Favorites, Recents, and theme preferences are stored locally in browser extension storage. Favorites and Recents are separated by provider.

Review [Security and Privacy](security.md) before approving folders or installing the native host.

## Project layout

| Path | Purpose |
|---|---|
| `manifest.json` | Manifest V3 configuration, permissions, side-panel entry point, and minimum browser version. |
| `sidepanel.html`, `sidepanel.css`, `sidepanel.js` | User interface, interaction handling, provider orchestration, and views. |
| `display-mode.js`, `workspace-mode.js` | Early workspace-layout selection and safe, one-time full-screen launch-state transfer. |
| `background.js` | Configures the extension action to open the side panel. |
| `file-provider.js` | Provider registry and active-provider selection. |
| `native-bridge.js` | Native Messaging connection, protocol handshake, request correlation, timeout, and cancellation handling. |
| `providers/windows-provider.js` | Windows provider adapter for folder, search, metadata, and file operations. |
| `native-host/windows/` | C# Windows Native Messaging host, filesystem/search implementation, installer, and uninstaller. |
| `index-db.js`, `indexer.js`, `search-worker.js` | Browser-mode catalogue, directory discovery, and local name/path search. These are loaded on demand in browser mode. |
| `list-utils.js`, `selection-utils.js`, `zip.js` | Pagination, selection, and browser ZIP helpers. |
| `tests/` | Node.js regression tests for browser modules, native request contracts, migrations, installation scripts, selection, and virtualized lists. |
| `README.md` | Project overview and installation overview. |
| `guide.md` | User walkthrough, function reference, operation limits, and troubleshooting guide. |
| `RELEASE-1.0.0-CHECKLIST.md` | Windows acceptance checks for the original stable-release baseline. |
| `RELEASE-1.1.0-CHECKLIST.md` | Original full-screen workspace acceptance checks.
| `RELEASE-1.2.0-CHECKLIST.md` | Folder tree and Explorer-style Details view acceptance checks. |
| `security.md` | Security model and vulnerability reporting instructions. |
| `CHANGELOG.md` | Release history. |
| `LICENSE.txt` | Proprietary source-available license terms. |

## Development and validation

Node.js 20 or later is recommended for the included test suite. From the project root, run:

```bash
node --test tests/*.test.mjs
```

The Node.js tests validate JavaScript behavior and source-level contracts. They do **not** compile the C# Windows host, execute the PowerShell installer, or replace manual testing in Chrome/Edge on Windows.

For a release build, run the [1.0.0 Windows acceptance checklist](RELEASE-1.0.0-CHECKLIST.md) on a Windows 10/11 x64 machine. It covers:

1. `Start.bat` builds and registers the native host for the exact extension ID and selected browser.
2. PocketFiles completes the native handshake and opens the Windows folder picker.
3. Directory listing, pagination, Windows Search, and live filename fallback work on representative folders.
4. Open, Run, Reveal, Properties, clipboard copy/paste, rename, move, Recycle Bin, ZIP, extraction, and dropped-file upload behave as documented.
5. Browser picker mode still restores a folder and searches its discovered catalogue.
6. Existing browser IndexedDB data remains intact after schema migration.

## License

PocketFiles is **not an unrestricted open-source project**. It is distributed under the [Pocketfile Proprietary Source-Available License](LICENSE.txt). The license permits personal source inspection, evaluation, and testing and use of an official, unmodified release for personal, non-commercial purposes. It does not generally permit modification, redistribution, resale, or commercial use without prior written permission. Read `LICENSE.txt` before using or sharing the project.
