<div align="center">
  <img src="icons/logo.svg" alt="PocketFiles logo" width="88" height="88">
  <h1>PocketFiles</h1>
  <p><strong>A local-first file workspace for Chromium browsers.</strong></p>
  <p>Browse, search, preview, organize, and transfer files from folders you explicitly connect — with direct Windows integration when available.</p>
</div>

---

## What is PocketFiles?

PocketFiles is a Manifest V3 browser extension that turns the browser side panel into a practical workspace for local files. It supports two folder-access providers:

- **Windows native mode** uses a locally installed C# Native Messaging host to access approved Windows folders, query the Windows Search index, and perform native file operations.
- **Browser folder mode** uses the browser's File System Access API. It keeps browser-managed folder handles and discovered file metadata in IndexedDB and is available as a fallback or a deliberately selected mode.

PocketFiles is an interface over folders you choose. It is not a cloud drive, does not upload your files to a PocketFiles service, and does not attempt to replace the Windows filesystem or Windows Search.

## Why we built it

### What problem does it solve?

Working with local files often means switching between File Explorer, search, previews, archive tools, and a browser's upload controls. PocketFiles brings many of those everyday tasks into one browser-accessible workspace.

On Windows, the design avoids maintaining a second persistent catalogue of the filesystem just to browse and search. Windows remains the source of truth for file and directory information; Windows Search supplies indexed results; PocketFiles provides navigation, search controls, previews, selection, and file-management workflows. A bounded live filename scan can supplement Windows Search when a matching filename is not in the index.

For environments where the native host is unavailable or not wanted, browser folder mode provides a separate browser-managed workflow.

## What does it look like?

PocketFiles has two layouts:

**Compact side panel** — a narrow workspace opened from the browser toolbar. It provides folder navigation, search, list/grid display, selection, and file actions without leaving the current browser tab.

**Full-screen workspace** — a dedicated app-style browser window with more room for file management. Its left side contains the views supported by the active provider (Windows native mode focuses on the connected folder; browser mode also provides Recent and Favorites) and an expandable folder tree rooted at the connected folder. The tab strip supports multiple locations within the connected root. The navigation row provides Back, Forward, Up, Refresh, breadcrumbs, and provider-aware search. The command bar exposes the existing folder and file actions. Details headers sort the records currently loaded by Name, Date modified, Type, or Size; subsequent provider pages are merged into the loaded set and sorted again. The main pane displays real provider records; Details view is the default and shows **Name**, **Date modified** (including time), **Type**, and **Size**, while grid view remains available. An optional right-side Preview pane renders the selected file through the existing Windows-native or browser file-reading path.

```text
┌────────────────────────────── POCKETFILES ──────────────────────────────┐
│ Search files and folders...                         [Names] [Names + content] │
├───────────────────────┬────────────────────────────────────────────────┤
│ All files             │ Name             Date modified   Type     Size │
│ Recent                │ 📁 Projects       18 Dec 2026     Folder        │
│ Favorites             │ 📁 Downloads      17 Dec 2026     Folder        │
│                       │ 📄 README.md      18 Dec 2026     MD       12 KB │
│ Folders               │ 📄 manifest.json  18 Dec 2026     JSON      2 KB │
│  ▾ Connected folder   │                                                │
│    ▸ Documents        │                                                │
│    ▸ Projects         │                                                │
└───────────────────────┴────────────────────────────────────────────────┘
```

The illustration is a layout guide, not an application screenshot. The folder tree contains only real folders returned by the selected provider and expands on demand; files appear in the main pane. The demo reference includes sample records only to communicate layout; PocketFiles does not ship those records. Folder sizes are left blank in Details view, matching Explorer conventions and avoiding expensive recursive size calculations during ordinary browsing.

## Who is it for?

PocketFiles is intended for people who:

- Use a desktop Chromium browser and regularly work with local files.
- Prefer a quick file workspace beside their browser rather than repeatedly switching applications.
- Want Windows Search and Windows filesystem operations available inside a browser interface.
- Need a browser-only folder workflow on a compatible desktop browser.
- Prefer local-first tools that operate on folders they explicitly select.

Windows native mode is specifically for Windows 10/11 x64 users. Browser folder mode is for users whose browser supports the required File System Access API.

## What can I do with it?

### Windows native mode

After installing the Native Host and approving a folder, PocketFiles can:

- **Browse folders:** list immediate directory contents directly from Windows, using progressive cursor-based paging.
- **Search names:** query Windows Search for indexed names and supplement filename-like or zero-result queries with a bounded live scan of the approved folder.
- **Search indexed content:** search file contents when Windows has indexed the location and the file type has a suitable content filter. This is not a full-content scan of every file.
- **View metadata:** retrieve file/folder type, size, modification time, extension, hidden/read-only flags, and other supported metadata from Windows.
- **Preview and read files:** preview supported images, PDFs, and text files; save/download supported files.
- **Open and reveal:** open an item with its Windows shell association or reveal it in File Explorer.
- **Run supported programs:** launch `.exe`, `.com`, `.scr`, `.bat`, and `.cmd` files after an in-app confirmation. Other script, installer, and shortcut types are not included in the dedicated Run action.
- **Organize items:** create folders, rename items, move items within an approved root, and send selected items to the Recycle Bin.
- **Copy and paste files:** copy selected PocketFiles items to the Windows file clipboard, or paste files copied in File Explorer into the current PocketFiles folder.
- **Work with archives:** create ZIP archives and extract ZIP files into a new folder.
- **Add files:** drag files into the workspace to write them into the current folder.

Windows operations run under the current Windows user and are confined to user-approved roots. The host exposes specific operations rather than a general shell or arbitrary command-execution interface. See [Security and Privacy](security.md) and the [Windows Native Host reference](native-host/windows/README.md) for the exact safeguards and operation limits.

### Browser folder mode

When you use **Use browser picker**, PocketFiles can:

- Select and browse a folder through the browser File System Access API.
- Discover the current directory or explicitly discover the entire connected folder.
- Search discovered names and relative paths with a local search worker.
- Preview supported files, save files, and use browser-supported ZIP and file-add workflows.
- Keep directory handles and discovered metadata in IndexedDB so the folder can be restored when browser permissions allow it.

Browser folder mode searches names and paths, not file contents. It does not provide the Windows-native operations such as Run, Reveal in Explorer, native clipboard integration, or Recycle Bin handling.

### Shared workspace features

- List and grid layouts, with virtualized rendering for large views.
- Multi-selection and item-level Favorites.
- Provider-scoped Favorites and Recent state.
- Light and dark themes, with system appearance as the initial preference.
- Search mode controls in Windows mode: **Names** and **Names + content**.
- A full-screen Explorer-style workspace with an expandable folder tree and Details columns.

### Windows Search and live filename fallback

Windows Search queries the local `SystemIndex` catalogue through the Windows Search OLE DB provider, with `ISearchQueryHelper` used to build the query. Search is scoped to the active approved root. Windows Search can only return items represented in its index. For filename-like and zero-hit queries, PocketFiles can perform a bounded on-demand filesystem traversal to find names missing from the index. That fallback does not search file contents and is limited by entry-count and time safeguards. Search result and fallback limits are documented in the [user guide](guide.md) and [native host reference](native-host/windows/README.md).

## What is its current status?

The source tree in this repository is **PocketFiles 1.4.5**. It includes the Windows native provider, browser folder provider, native file workflows, compact side panel, and full-screen Explorer-style workspace with expandable folder navigation, Details view, independent tabs, navigation history, and an optional live Preview pane. The latest workspace polish adds a compact sliders-style Settings placeholder and subtle, theme-aware scrollbars for the file list, folder tree, preview, and properties panes. A tagged Windows release publishes two ready-to-use assets: `PocketFiles-1.4.5-Windows.zip` (the complete extension folder, including `Start.bat`) and `PocketFiles.NativeHost-win-x64.zip` (the precompiled self-contained Native Host). Each asset has a companion SHA-256 file.

The repository separates cross-platform JavaScript regression tests from Windows-native build and installer validation. The JavaScript suite checks UI/provider behavior and source-level integration contracts. The Windows suite publishes the C# Native Host with the .NET 10 SDK and executes the PowerShell installer in an isolated per-run registry location. Normal users install a precompiled host from the versioned GitHub Release and do not need the .NET SDK. Neither automated suite replaces final interactive verification in Chrome or Edge.

PocketFiles is loaded as an unpacked extension in this project workflow; this repository does not include a browser-store installation package.

## How was it built?

PocketFiles is split into an extension UI and an optional Windows native component:

| Layer | Technology | Responsibility |
|---|---|---|
| Extension UI | HTML, CSS, JavaScript (ES modules) | Side panel, full-screen workspace, navigation, rendering, selection, and previews |
| Browser integration | Chromium Manifest V3 APIs | Side panel, extension storage, session state, and Native Messaging connection |
| Windows provider | JavaScript provider adapter | Maps UI requests to native host operations |
| Native bridge | Chrome/Edge Native Messaging | Length-prefixed JSON messages, handshake, capabilities, request correlation, and cancellation |
| Windows Native Host | C# on .NET 10 (`net10.0-windows`) | Approved-root management, filesystem operations, clipboard, archives, and Windows Search |
| Windows search | Windows Search OLE DB provider and `ISearchQueryHelper` | Queries the local `SystemIndex` catalogue |
| Browser provider | File System Access API, IndexedDB, Web Worker | Browser-managed browsing, discovery, and local name/path search |
| Tests | Node.js built-in test runner, PowerShell, and .NET 10 SDK | JavaScript regressions plus Windows C# build and native installer integration checks |

Windows native mode does not load the browser indexer or open its IndexedDB catalogue at startup. Browser indexing modules are loaded only when browser folder mode is selected or restored. Browser mode retains its own catalogue and search worker; that data path is separate from Windows native browsing.

## What do I need before installing it?

### For normal use

- Windows 10 or Windows 11, 64-bit, for Windows native mode.
- Google Chrome 141 or later for the full-screen workspace transition (the release uses `chrome.sidePanel.close`). The Manifest V3 extension and native provider are designed for desktop Chromium browsers; Edge should be tested against its exposed Side Panel API version.
- The PocketFiles release ZIP extracted to a folder you can keep in place.
- Internet access on first native setup so `Start.bat` can download the precompiled Native Host release asset and its SHA-256 checksum.

You do **not** need Git, Node.js, the .NET SDK, or a separate .NET runtime to install a published release. The Native Host is built in GitHub Actions as a self-contained Windows x64 executable.

### One browser-required action

For this repository's unpacked-extension distribution, Chrome or Edge requires the user to enable Developer mode and choose **Load unpacked** once. `Start.bat` displays the correct extensions-page address without opening the browser automatically. It asks you to confirm Developer mode, confirm that the ZIP is extracted, and follow the Load unpacked steps. You then enter the 32-character extension ID; setup validates it against the browser profile entry (Preferences or Secure Preferences) for the exact PocketFiles folder and asks again if it is invalid or does not match.

This one-time browser confirmation cannot be silently bypassed by a generic local installer on unmanaged Windows. For a fully one-click browser extension installation, PocketFiles must be published through the Chrome Web Store (or deployed through a managed enterprise extension policy). See the [Chrome distribution documentation](https://developer.chrome.com/docs/extensions/how-to/distribute).

### For contributors building from source

- Node.js 20 or later (CI uses Node.js 22).
- Windows 10/11 x64 for Native Host build and installer integration tests.
- .NET 10 SDK and Windows PowerShell 5.1 or PowerShell 7 for source builds and native tests.
- Internet access for NuGet restore during a source build.

The .NET SDK is a development/test dependency only. It is not needed by users installing a published precompiled release.

## Install PocketFiles

### How do I install and run it locally?

1. Download the latest `PocketFiles-<version>-Windows.zip` asset from the [GitHub Releases page](https://github.com/darshseraphic/Pocketfile/releases). Use a tagged release for normal installation; source snapshots from **Code → Download ZIP** are unsigned and are not accepted by the signed setup flow.
2. Extract the ZIP to a stable folder. Do not move the folder after loading it into the browser.
3. Double-click `Start.bat` and choose Chrome or Edge.
4. In the setup window, confirm that Developer mode is enabled. The script prints `chrome://extensions/` or `edge://extensions/` but does not open a browser window automatically.
5. Confirm that the ZIP was extracted. On the browser extensions page, enable **Developer mode**, click **Load unpacked**, select the extracted PocketFiles project folder containing `manifest.json`, and return to setup.
6. Enter the extension ID shown on the PocketFiles extension card. Setup checks that it is exactly 32 characters and matches the extension loaded from this exact project folder; an incorrect ID is rejected and requested again.
7. Setup downloads the precompiled version-matched Native Host, verifies its SHA-256 checksum and requires a valid, Windows-trusted Authenticode signature before registering the host for the current Windows user. Unsigned, invalid, or untrusted binaries are rejected; there is no continue-anyway option.
8. Manually return to the browser extensions page, click **Reload** on PocketFiles, and open its side panel.
9. In PocketFiles, click **Connect folder** and choose a Windows folder.

For an existing unpacked installation loaded from this exact project path, enter its displayed extension ID when prompted; setup validates it against the browser profile and proceeds without asking you to load the extension again. For Edge, run `Start.bat Edge`; for Chrome, run `Start.bat Chrome`.

The Native Host executable is installed into a unique versioned directory under `native-host/windows/publish/releases` in the extracted project folder, and the Native Messaging registration is written under the current user's `HKCU` registry hive. The installer normally does not require administrator privileges. It installs into a unique versioned directory and updates the registered manifest only after the executable has been verified, preserving any previous working registration if installation fails.

### If you downloaded a development snapshot before the matching release asset exists

The normal installer expects the precompiled asset named `PocketFiles.NativeHost-win-x64.zip` on the GitHub Release matching the version in `manifest.json`. If that version has not been published yet, setup stops with an actionable message; it does not install developer tools or compile from source for an end user. Contributors can explicitly build the host:

```powershell
.\native-host\windows\Install-NativeHost.ps1 -ExtensionId YOUR_EXTENSION_ID -Browser Chrome -BuildFromSource
```

The fallback is for development and CI, not the recommended end-user installation route.

### Connect a folder

1. Open PocketFiles in the browser side panel or full-screen workspace.
2. Choose **Connect folder**.
3. In Windows native mode, select a folder in the Windows folder picker. It becomes an approved root for PocketFiles.
4. PocketFiles displays that folder's immediate contents. Open a folder to navigate into it; scroll to request later pages.

If the native host is unavailable or you prefer browser-managed access, choose **Use browser picker** and select a folder through the browser. Browser mode may ask you to grant or renew folder permission.

## How do I configure it (environment variables/API keys)?

There are **no user-configurable API keys, cloud accounts, `.env` files, or required runtime environment variables**. PocketFiles works against folders you select and local Windows/browser services.

During setup, `Start.bat` asks which browser to configure and runs dependency checks in verbose mode. It prints the selected extensions-page URL but never opens the browser automatically. You confirm Developer mode and extraction, follow the Load unpacked steps yourself, and enter the extension ID. Setup verifies that ID against the browser's stored extension path for the exact PocketFiles folder; a wrong or unverified ID is rejected and requested again.

The setup script verifies its own trusted Authenticode signature and records that certificate as the expected publisher, then downloads the precompiled Native Host asset that matches the project version from the public GitHub Release, checks its SHA-256 checksum, and requires the executable to have a valid Windows-trusted Authenticode signature before installation. It does not install the .NET SDK or run NuGet restore during a normal user installation. Contributors can use `-BuildFromSource`, which requires .NET 10 SDK and NuGet access.

### Code signing policy

PocketFiles Windows release downloads are published only after the release workflow has Authenticode-signed the Native Host executable and canonical setup script and verified both signatures. Each public signing request should receive a maintainer approval in SignPath. The installer refuses unsigned, altered, invalid, or untrusted setup scripts and Native Host binaries. The signature authenticates the signed release files; it does not imply that every third-party component or an arbitrary source snapshot is signed.

## Windows code signing (maintainers)

PocketFiles release assets are designed to be Authenticode-signed before publication. The tagged GitHub Actions workflow submits the Windows Native Host executable and canonical `Setup-PocketFiles.ps1` to SignPath for signing, verifies both returned signatures, and publishes the signed assets plus SHA-256 checksums. The workflow fails closed: if signing credentials are missing, the signing request fails, or either signature is not valid, no GitHub Release assets are published. End-user setup also rejects unsigned, invalid, or untrusted Native Host executables without offering an override.

To enable releases, configure a SignPath project connected to this GitHub repository and create an artifact configuration from `.signpath/artifact-configurations/windows-release.xml`. Use these workflow identifiers (the slugs are case-sensitive): project `PocketFiles`, signing policy `release-signing`, and artifact configuration `windows-release`. Configure the policy to use one publisher certificate for both files, require human approval for each public release, and restrict accepted builds to this repository's GitHub-hosted release workflow. The workflow also checks that the Native Host and setup script share the exact same certificate thumbprint. Follow SignPath's current GitHub integration guide when setting up the project and policy.

In GitHub, open **Settings → Secrets and variables → Actions** and add:

- Secret `SIGNPATH_API_TOKEN`: a SignPath API token with permission to submit requests to the release-signing policy.
- Variable `SIGNPATH_ORGANIZATION_ID`: the SignPath organization ID.

The signing private key remains with SignPath's certificate infrastructure; do not put a PFX, private key, or signing password in this repository. An open-source project may apply to the SignPath Foundation program, but acceptance is subject to its eligibility and review requirements. Do not claim Foundation sponsorship or add its prescribed attribution unless the project has been accepted and the Foundation instructs you to do so.

A SHA-256 checksum detects archive corruption or tampering relative to the published checksum; it does not establish publisher identity. The Authenticode signature is independently required by the installer. A valid signature improves publisher verification, but Windows SmartScreen reputation can still take time to build for newly signed applications, so signing cannot guarantee that every first-time download is warning-free.

The native host stores approved Windows roots for the current user in `%LOCALAPPDATA%\PocketFiles\native-roots.json`. The extension keeps the active root ID and interface preferences in browser extension storage. Browser folder handles and discovered catalogue data are stored in IndexedDB for browser mode. Windows Search settings are managed by Windows, not by PocketFiles.

## Where are the main files located?

| Path | Purpose |
|---|---|
| `manifest.json` | Manifest V3 metadata, permissions, icons, side-panel entry point, and minimum Chrome version. |
| `sidepanel.html`, `sidepanel.css`, `sidepanel.js` | Main UI, layout, event handling, provider orchestration, and file views. |
| `display-mode.js`, `workspace-mode.js` | Selects compact-panel or full-screen workspace layout and transfers validated one-time workspace state; workspace tabs and navigation history are maintained in the full-screen window. |
| `background.js` | Configures the extension action to open the side panel. |
| `file-provider.js` | Provider registry and active-provider selection. |
| `native-bridge.js` | Native Messaging connection, handshake, capability detection, request correlation, timeout, and cancellation. |
| `providers/windows-provider.js` | JavaScript adapter for native Windows filesystem, search, and file operations. |
| `native-host/windows/Program.cs` | Native host entry point and message loop. |
| `native-host/windows/NativeOperations.cs` | Dispatches supported native methods and advertises capabilities. |
| `native-host/windows/DirectoryListingManager.cs` | Lazy, cursor-based Windows directory enumeration. |
| `native-host/windows/WindowsSearchClient.cs`, `SearchInterop.cs` | Windows Search query generation and OLE DB interop. |
| `native-host/windows/WindowsFileOperations.cs`, `WindowsFileManagement.cs`, `NativeClipboard.cs` | Metadata, open/run/reveal, reads, clipboard, ZIP, upload, and file-management operations. |
| `native-host/windows/RootManager.cs`, `ApprovedPathResolver.cs` | Approved-root registration and path-boundary enforcement. |
| `Start.bat`, `Setup-PocketFiles.ps1` | Guided bootstrap: verbose prerequisite checks, Developer mode and extraction confirmation, manual Load unpacked instructions, extension-ID verification, prebuilt host download, and Native Messaging registration. |
| `Setup-PocketFiles.ps1` | Guided one-command setup, browser-profile extension-ID discovery, prebuilt host download, and checksum verification. |
| `native-host/windows/Install-NativeHost.ps1`, `Uninstall-NativeHost.ps1` | Native Host registration, versioned installation, rollback, and removal. |
| `index-db.js`, `indexer.js`, `search-worker.js` | Browser-mode IndexedDB catalogue, directory discovery, and local name/path search. Loaded on demand in browser mode. |
| `list-utils.js`, `selection-utils.js`, `zip.js` | Pagination/virtualization helpers, selection utilities, and browser ZIP support. |
| `tests/` | JavaScript regression tests and the Windows native integration test harness. |
| `tests/native/Run-NativeTests.ps1` | Compiles/publishes the C# host through the installer and verifies isolated Native Messaging registration on Windows. |
| `scripts/test-js.mjs` | Runs all JavaScript regression tests without shell-dependent wildcard expansion. |
| `scripts/test-all.mjs` | Runs the JavaScript suite and, on Windows, the native build/installer test layer. |
| `.github/workflows/ci.yml` | Runs JavaScript checks on Linux and the complete suite on Windows with .NET 10. |
| `.github/workflows/release-windows.yml` | Builds the self-contained Windows Native Host on version tags, requires SignPath Authenticode signing for the Native Host and setup script, then publishes signed ZIP assets plus SHA-256 checksums. |
| `guide.md` | Full user guide and troubleshooting reference. |
| `security.md` | Security model, data handling, and vulnerability-reporting guidance. |
| `CONTRIBUTING.md` | Bug-report, feature-suggestion, and contribution guidance. |
| `CHANGELOG.md` | Release history. |
| `LICENSE.txt` | MIT License for PocketFiles project code; third-party components retain their own terms. |

## How do I run the tests?

Run tests from the repository root. The commands are deliberately separated so a JavaScript-only pass is never mistaken for a native Windows validation:

```bash
# Cross-platform JavaScript behavior and source-contract tests
npm run test:js

# Windows-only: compile/publish C# host and exercise the real installer
npm run test:native

# Complete suite: JavaScript plus Windows-native validation (Windows only)
npm test
```

`node scripts/test-js.mjs` (and `npm run test:js`) covers JavaScript behavior and source-level contracts only. It does **not** compile C# or execute the PowerShell installer. The native test harness requires Windows, Windows PowerShell 5.1 or PowerShell 7, and the .NET 10 SDK. It parses the installer scripts, publishes the C# host, runs `Install-NativeHost.ps1` in a test mode that writes to a temporary directory and a unique `HKCU\Software\PocketFiles\InstallerTests` key, verifies the generated executable/manifest/registry mapping, checks invalid inputs, and confirms that the real Chrome registration is unchanged. Test artifacts and the isolated registry key are removed afterward.

`npm test` orchestrates both layers and intentionally reports a failure on non-Windows systems after the JavaScript tests, because the complete native checks cannot run there. GitHub Actions runs the JavaScript suite on Linux and the complete suite on `windows-latest` with .NET 10. After automated tests pass, use [RELEASE-1.4.5-CHECKLIST.md](RELEASE-1.4.5-CHECKLIST.md) for interactive verification of the folder tree, Details view, native browsing, and the rest of the user workflow in Chrome or Edge.

## How can I contribute or report bugs?

Please read [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`LICENSE.txt`](LICENSE.txt) before preparing changes. PocketFiles is distributed under the MIT License, so forks, modifications, redistribution, and community pull requests are welcome under its attribution and license-notice conditions.

### Report a bug

When reporting a problem, include:

- PocketFiles version and the browser name/version.
- Windows version, if Windows native mode is involved.
- Whether Windows native mode or browser folder mode was active.
- The steps needed to reproduce the issue.
- What you expected and what happened instead.
- Exact error text and relevant console output, with private paths and file information removed.

Do not attach sensitive file contents, personal directory names, or private data unless they are necessary and you have removed identifying details.

### Suggest an improvement

Explain the user problem, the workflow affected, and the behavior you would expect. For code contributions, fork the repository, create a focused branch, run the relevant tests, and submit a pull request.

### Security issues

Do not publish suspected vulnerabilities as public issues. Follow the private reporting instructions in [`security.md`](security.md).

**Project contact:** Darshseraphic — [Darsh.seraphic@gmail.com](mailto:Darsh.seraphic@gmail.com)

## How is it licensed?

PocketFiles is distributed under the **MIT License** in [`LICENSE.txt`](LICENSE.txt). You may use, copy, modify, merge, publish, distribute, sublicense, and sell copies of the project, provided the copyright and permission notice is included in copies or substantial portions of the software.

The MIT License applies to PocketFiles project materials owned by the project copyright holder. Third-party dependencies, trademarks, and separately identified assets may have their own license or usage terms.

---

<p align="center"><strong>PocketFiles</strong> — your local files, one focused workspace.</p>
