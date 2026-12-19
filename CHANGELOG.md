## 1.4.5 - 2026-12-19

### Fixed
- Replace PowerShell `Read-Host` prompts in the guided installer with direct interactive console input so Enter and extension-ID entry are handled in the same terminal window.
- Remove all automatic browser-launch behavior from the guided setup path; Chrome and Edge extension pages are displayed as URLs for the user to open manually.
- Make the Load unpacked step explicitly wait for Enter, with repeat-instructions and quit options, before advancing to the Extension ID prompt.
- Ensure the Extension ID prompt is always reached after the user confirms Load unpacked, even when Chromium profile metadata is temporarily unavailable.
- Retry malformed and mismatched Extension IDs with a clear WRONG ID message; automatically verify against the exact loaded project folder whenever browser profile data is readable.
- Add a manual visual-confirmation fallback only when browser profile metadata cannot be inspected.
- Print the full Start.bat and PowerShell setup paths and enforce a matching 1.4.5 manifest/setup-script version to expose stale or mixed installation files.

### Installer
- Rework Start.bat with a 1.4.5 banner, selected browser, project path, and explicit no-auto-launch instructions.
- Keep dependency checks verbose and retain the precompiled Native Host installation path without requiring the .NET SDK for end users.
- Improve diagnostics for redirected or unavailable console input.

### Validation
- Add guided-installer regression tests for prompt ordering, interactive input, no browser auto-launch, version consistency, and Extension ID retry behavior.

# Changelog

## 1.4.4 - 2026-12-19

### Guided Windows setup
- Rework `Start.bat` into a verbose, step-by-step Windows setup entry point for Chrome and Edge.
- Check 64-bit Windows, PowerShell 5.1+, browser availability, ZIP extraction support, current-user Registry access, and secure HTTPS prerequisites before setup.
- Offer to install the selected browser through `winget` when it is not detected and `winget` is available.
- Explicitly confirm Developer mode and that the PocketFiles release ZIP has been extracted.
- Print `chrome://extensions/` or `edge://extensions/` and the exact **Load unpacked** instructions without automatically opening a browser window.
- Ask the user to enter the 32-character extension ID and verify it against the browser profile entry in either Preferences or Secure Preferences whose loaded path matches the exact PocketFiles project folder.
- Reject malformed, incorrect, or unverified IDs and request the ID again; support non-default browser User Data folders.
- Pass `-Verbose` from `Start.bat` so prerequisite checks, profile discovery, download verification, and installation steps are visible.
- Keep normal installation based on the precompiled self-contained Native Host; .NET SDK, NuGet, Git, and Node.js remain developer-only dependencies.

### Release workflow reliability
- Remove a duplicated `-Encoding ascii` parameter from the Windows release checksum step.

### Documentation and tests
- Update README, user guide, public installation page, and Native Host setup documentation for the new interactive flow.
- Add installer-contract coverage for Developer mode confirmation, archive extraction confirmation, manual Load unpacked instructions, extension-ID verification/retry, verbose checks, and the no-auto-open behavior.
- Align extension and package metadata at 1.4.4.
- No Native Messaging protocol, native host source, or database schema changes.

## 1.4.3 - 2026-12-19

### Workspace visual polish
- Replace the previous Settings placeholder gear with a cleaner three-slider/tuning icon that better matches the compact workspace action cluster. Settings remains disabled until its functionality is implemented.
- Restyle scrollbars in the file list, folder tree, preview content, and properties content with a slim 6px track, rounded thumb, and subtle theme-aware colors.
- Keep scrollbar thumbs visually quiet while idle; reveal them on hover or keyboard focus, with a clearer hover state for precise scrolling.
- Apply matching scrollbar behavior in light and dark themes without changing scroll container behavior or pagination.

### Release metadata
- Align extension and package versions at 1.4.3.
- No Native Host, Native Messaging protocol, or database schema changes. Reload the extension; Start.bat is not required.

## 1.4.2 - 2026-12-19

### Workspace header and navigation
- Move the compact workspace search field into the top action row so it no longer collides with the full-screen, Settings placeholder, or theme controls.
- Keep search mode and scope controls in the command bar, preserving Names / Names + content and browser discovery controls.
- Add a disabled Settings button placeholder beside the workspace display and theme controls for a future settings implementation.
- Match the folder navigation sidebar background to the main content surface in both light and dark themes.

### Full-screen window lifecycle
- Close the source Chrome side panel after the dedicated workspace window opens, preventing the old compact side-panel UI from remaining visible behind the workspace.
- Require Chrome 141 or newer for the Side Panel close API used by the workspace transition.
- Reopen the source side panel through the existing return-to-panel action.

### Refresh behavior
- Refresh the active directory from the provider, rebuild the workspace folder tree, and synchronize the selected path.
- Re-run the current search after refreshing the underlying folder data.
- Refresh browser Recent and Favorites records when those views are active.

### Release metadata
- Align extension and package versions at 1.4.2.
- No Native Host, native messaging protocol, or database schema changes. Reload the extension; Start.bat is not required.

## 1.4.1 - 2026-12-19

### Explorer-style workspace polish
- Rework the full-screen window to more closely follow the supplied File Explorer reference: top-level folder tabs, Back/Forward/Up/Refresh controls, breadcrumb address, search, command toolbar, left navigation tree, Details list, optional Preview pane, and status footer.
- Move the existing Refresh control into the navigation row beside Back, Forward, and Up; remove an unused duplicate Up control.
- Make Details headers sortable by Name, Date modified, Type, and Size, with direction indicators and keyboard focus styling. Sorting applies to records currently loaded by the active provider; pagination remains provider-driven.
- Preserve independent tab paths, search text, view, sort settings, and navigation history within the connected root.
- Clear stale preview content when switching tabs or changing the active location.
- Preserve browser Recent and Favorites when opening or restoring the full-screen workspace; Windows native mode continues to focus on the connected-folder view.
- Populate the folder tree, file list, metadata, and Preview pane only from real provider results. Demo-only records are not included.

### Release metadata
- Align extension, package, UI badge, and installer banner at version 1.4.1.
- No C# Native Host or Native Messaging protocol changes. Reload the extension; `Start.bat` is not required for this UI update.

## 1.4.0 - 2026-12-19

### Explorer-inspired full-screen workspace
- Rework the full-screen window to follow the supplied Explorer-style reference: compact top tab strip, folder history controls, breadcrumb address bar, provider-aware search, and a command toolbar.
- Add multiple workspace tabs. Each tab stores its own current relative path, view, search query, grid/details preference, and Back/Forward navigation history while sharing the active connected provider root.
- Reorganize the left navigation into Quick access views and the connected-root folder tree. The tree continues to load only real immediate subfolders through the active provider; it does not show fabricated drives or sample folders.
- Add an optional right-side Preview pane that reuses the existing native/browser file-reading path and displays actual selected file content when supported.
- Keep the main Details view populated from provider records, including real modification timestamps, file types, and file sizes. Folder aggregate sizes remain blank to avoid recursive size scans.
- Keep grid view, selection, native operations, browser fallback, search modes, and the compact side-panel layout intact.

### Navigation and accessibility
- Add Back, Forward, Up, Refresh, New tab, Close tab, and Preview controls for the full-screen workspace.
- Add Ctrl+T, Ctrl+W, Alt+Left, and Alt+Right workspace shortcuts.
- Preserve the original compact side-panel UI; workspace-specific layout moves existing live controls rather than duplicating business logic.

### Release metadata
- Align extension, package, and visible UI version at 1.4.0.
- No Windows Native Host or Native Messaging protocol changes are required.

## 1.3.1 - 2026-12-19

### Fixed
- Fix Chrome's `An invalid form control with name='' is not focusable` error in confirmation-only action dialogs.
- Disable the action-dialog text input whenever a dialog does not require user input, keeping hidden controls out of native form constraint validation.
- Keep visible input dialogs subject to required-field validation and give the control a stable form name.
- Reset stale custom validity state whenever the reusable action dialog is opened.

### Release metadata
- Align the extension, package, visible version badge, installer banner, and acceptance checklist at version 1.3.1.
- No Native Host or Native Messaging protocol changes; `Start.bat` does not need to rebuild the host for this patch.

## 1.3.0 - 2026-12-19

### Distribution and community
- Streamline first-run setup through `Start.bat`: browser selection, guided unpacked-extension loading, extension-ID discovery, version-matched prebuilt Native Host download, SHA-256 verification, and per-user registration.
- Add a Windows GitHub Release workflow that builds the complete versioned PocketFiles project ZIP plus a self-contained Native Host ZIP, with SHA-256 checksums for both, for each matching `v<manifest-version>` tag.
- Support optional Authenticode signing through protected GitHub Actions PFX secrets; unsigned builds are labeled and require explicit setup confirmation.
- Replace the restrictive project terms with the MIT License and update contribution guidance to welcome forks, modifications, redistribution, and pull requests.

### Lower-friction Windows setup
- Replace the extension-ID copy/paste prompt with browser-profile discovery that matches the currently loaded unpacked PocketFiles path.
- Make `Start.bat` the single setup entry point; it opens the browser extensions page when needed and guides the one-time **Load unpacked** confirmation.
- Download the version-matched, self-contained Windows Native Host release ZIP and SHA-256 checksum instead of compiling the host on every end-user machine.
- Verify the downloaded archive checksum before extracting or registering the executable.
- Add a precompiled-host installation path to `Install-NativeHost.ps1`; keep `-BuildFromSource` for contributors and CI.
- Add a GitHub tag-release workflow that builds the Windows x64 host, publishes its ZIP and checksum, and supports optional Authenticode signing via repository secrets.
- Make setup warnings explicit when a release binary is not Authenticode-signed; checksum validation is not described as a code signature.
- Document the one remaining browser action required for locally distributed unpacked extensions; full consumer one-click installation requires Chrome Web Store distribution or a managed enterprise policy.

### Licensing and community
- Replace the restrictive proprietary source-available terms with the standard MIT License for PocketFiles project materials.
- Update `CONTRIBUTING.md` to welcome forks, modifications, redistribution, issues, and pull requests under the MIT License.
- Update README, user guide, Native Host documentation, security notes, and the project site to reflect the release installer and MIT licensing.

### Release metadata
- Align the extension, package, side-panel badge, and installer at version 1.3.0.
- Keep Native Messaging protocol version 2 and the existing native host handshake compatibility unchanged.

## 1.2.0 - 2026-12-18

### Repository hygiene and validation
- Remove superseded contribution guidance, internal architecture audit notes, older release checklists, and unused website/host-manifest assets; retain the canonical `CONTRIBUTING.md` and current 1.2.0 Windows acceptance checklist.
- Add separate JavaScript-only and Windows-native test commands so source-contract tests are not mistaken for a C# build or installer test.
- Add an isolated installer test mode that compiles/publishes the native host, generates and verifies a manifest, and registers only under a unique per-run `HKCU\Software\PocketFiles\InstallerTests` key.
- Add a Windows PowerShell integration harness that validates installer syntax, valid/invalid inputs, generated executable/manifest paths, registry registration, and non-interference with the real Chrome registration.
- Add GitHub Actions jobs for cross-platform JavaScript tests and full Windows/.NET 10 native tests.
- Update documentation and the static project site to point to the canonical `CONTRIBUTING.md`.

### Explorer-style full-screen workspace
- Add an expandable folder tree to the left workspace navigation, rooted at the connected folder.
- Load immediate subfolders on demand through the active provider; Windows mode uses paged native directory listings and does not recursively index the tree.
- Add expand/collapse, folder selection, active-path synchronization, retry handling, and “Show more folders…” paging for large directories.
- Add an Explorer-style Details header and row layout with Name, Date modified (local date and time), Type, and Size columns.
- Make Details view the default when opening the full-screen workspace; keep grid view available through the existing layout control.
- Keep the compact side-panel presentation unchanged.
- Show file sizes in the Size column; folder aggregate sizes are not calculated during ordinary browsing, matching Windows Explorer's standard Details view and avoiding recursive work on every folder row.

### Compatibility and performance
- Use the existing provider APIs and cursor-based directory listing; no Native Messaging protocol change or native-host rebuild is required.
- Keep folder-tree expansion lazy and scoped to immediate children.
- Do not follow reparse points while building the Windows folder tree.
- Preserve existing provider, search, selection, and file-operation workflows.

## 1.1.0 - 2026-12-18

### Full-screen workspace
- Add a dedicated full-screen workspace button beside the theme control in the side panel.
- Open PocketFiles in a focused, borderless Chrome popup window using the browser window API's `fullscreen` state, removing the tab strip and address bar while retaining a native desktop window experience.
- Use a responsive desktop layout in the full-screen workspace, with a left navigation rail for All files, Recent, and Favorites, a wide search area, and an expanded file browser.
- Preserve the active provider, connected folder, current relative directory, search query, view, and list/grid layout when opening the full-screen workspace.
- Add a return action that reopens PocketFiles in the originating browser side panel and then closes the full-screen workspace window.
- Fall back to a maximized app window if the originating side panel cannot be reopened.
- Keep the existing compact side-panel layout unchanged.

### Compatibility and permissions
- Use the Chrome `windows` API to create and manage the app window; no additional host protocol or native-host rebuild is required.
- Keep Native Messaging protocol version 2 and the Windows Native Host implementation unchanged.

### Tests
- Add coverage for workspace launch-state validation, URL construction, full-screen UI state, return-to-panel behavior, and release metadata.

## 1.0.0 - 2026-12-16

### Stable release baseline
- Promote the 0.9.0 provider-isolation architecture to the PocketFiles 1.0.0 release baseline.
- Align the extension manifest, package metadata, visible side-panel version, Windows Native Messaging handshake version, and installer banner at 1.0.0.
- Add a Windows release-acceptance checklist that distinguishes automated Node.js checks from required browser/native-host end-to-end checks.
- Keep Native Messaging protocol version 2; the 1.0.0 release does not change the wire protocol.

### Documentation
- Rewrite `README.md` as a complete project overview covering the product purpose, design rationale, feature sets, provider differences, requirements, installation, data handling, development, and license.
- Expand `guide.md` into a user guide for connection setup, every user-facing file/search operation, keyboard shortcuts, operation limits, and troubleshooting.
- Align Windows Native Host documentation with the 1.0.0 release and document the actual Windows installation requirements and limits.
- Correct the contribution guidance so it matches the Pocketfile Proprietary Source-Available License and PocketFiles-specific workflows.

### Validation boundary
- Run the complete Node.js regression suite and static project metadata checks before packaging.
- Windows .NET compilation, PowerShell installation, and real Chrome/Edge filesystem integration must still be verified on a Windows 10/11 x64 machine; the Linux packaging environment cannot perform those end-to-end checks.

## 0.9.0 - 2026-12-16

### Native architecture
- Replace eager static imports of `index-db.js` and `indexer.js` with lazy dynamic imports that run only after the browser provider is explicitly selected or restored.
- Keep the browser search worker lazy; it is created only when a browser-mode search is requested.
- Make native-first startup skip legacy browser-root restoration whenever the Windows native host is available.
- Add hard native-mode guards to `indexRoot()`, `loadDirectorySurface()`, directory-surface persistence, entire-folder discovery, search-worker startup, IndexedDB search fallback, and visible-metadata hydration.
- Resolve selected native paths from the resident in-memory page cache or live Windows metadata instead of querying the browser IndexedDB catalogue.

### IndexedDB schema v5
- Add a `providerState` object store for provider-scoped persisted state.
- Copy legacy `handles.root` and `handles.root-id` values to `browser.root` and `browser.root-id` only when the new keys are absent; retain the original keys and avoid overwriting future selections on later schema upgrades.
- Tag existing and newly written catalogue records and metadata as `provider: browser`.
- Preserve existing browser handles, catalogue rows, and metadata; no destructive database reset is performed.
- Keep the old handle APIs available for compatibility and maintenance.

### Provider preferences
- Separate Windows and browser Favorites/Recents storage.
- Preserve legacy shared Favorites/Recents in both provider scopes during a one-time migration because older records do not identify their source provider.
- Load and persist provider preferences when the active provider changes.

### Installer
- Improve `Start.bat` with project/installer checks, extension-ID validation, and Chrome/Edge selection.
- Strengthen PowerShell installer preflight checks and post-registration manifest verification.
- Restore the previous native messaging manifest if registration or verification fails.
- Preserve immutable versioned native-host publishing and per-user (`HKCU`) registration.

### Documentation and tests
- Document provider isolation, the v5 non-destructive migration, and the updated installation flow.
- Add regression coverage for native-mode lazy loading, provider-scoped preferences, migration markers, and installer validation/rollback.

## 0.8.5

### Added
- Add a dedicated **Run in Windows** action for selected `.exe`, `.com`, `.scr`, `.bat`, and `.cmd` files in native mode.
- Add an explicit confirmation step before launching a program or command script.
- Route launches through the Windows Shell `open` verb using the approved, root-confined file path and the file's containing directory as its working directory.
- Show **Run in Windows** in the file preview for supported executable and command-script types.
- Advertise the constrained `runExecutable` capability through the native host handshake.

### Security
- Restrict direct execution to an explicit extension allowlist; PowerShell scripts, installers, shortcuts, and other file types are not enabled by this action.
- Do not accept command-line arguments or arbitrary executable paths from the extension.
- Do not request elevation or use the `runas` shell verb; Windows may still present its own UAC prompt if the target program requires it.
- Continue resolving launch paths beneath user-approved roots and rejecting reparse-point traversal.

### Tests
- Add provider, native dispatch, execution policy, and UI confirmation regression checks.

## 0.8.4
- Replace the opaque WinForms file-drop clipboard call with explicit Win32 `CF_HDROP` publication backed by movable global memory.
- Add the Shell `Preferred DropEffect` copy hint and the single-file `FileNameW` compatibility format.
- Keep a valid clipboard owner window alive for the native-host lifetime and verify that the published file paths round-trip exactly.
- Verify the file-drop list after publishing it to the Windows clipboard and report the formats that were accepted.
- Add native-mode Ctrl+C for selected items as well as Ctrl+V for pasting OS clipboard files into the current folder.
- Reject overlapping parent-folder/child-file selections before publishing clipboard data.
- Add native `Ctrl+V`/Paste support to copy files and folders from the Windows clipboard into the currently open approved folder.
- Restrict clipboard paste sources to paths that are present in the Windows file clipboard; the extension cannot submit arbitrary external source paths.
- Reject cut/move clipboard operations, unsupported device paths, reparse points, nested selections, and paste-into-self cases.
- Add clipboard paste limits of 100 top-level items, 100,000 filesystem entries, and 10 GiB, with rollback of partial copies on failure.
- Add a native Paste toolbar action and preserve normal text paste inside editable controls.


## [0.8.3] - 2026-12-16

### Fixed
- Prevent native host publish failures when Chrome or Edge still has an older `PocketFiles.NativeHost.exe` process running.
- Publish each native host build into a unique, side-by-side release directory instead of overwriting the executable in `publish/`.
- Update the registered Native Messaging manifest only after the new executable has built successfully, leaving the previous installation intact on build failure.
- Retain the newest releases and any release with a running native host process; skip cleanup when process paths cannot be inspected.

### Improved
- Make repeated `Start.bat` installations safe while the PocketFiles extension or side panel is still open.
- Keep the existing Chrome/Edge extension ID, native host name, and approved-root data unchanged.

### Tests
- Add installer regression tests for versioned publishing, manifest update ordering, active-process protection, and Start.bat invocation.

## [0.8.2] - 2026-12-16

### Fixed
- Fix Windows native host compilation errors in `WindowsFileManagement.cs` by adding the class-local `TryDeleteFile` best-effort cleanup helper used by upload-session setup and cancellation. The similarly named helper in `WindowsFileOperations` is private to that class and is not accessible here.
- Keep upload staging cleanup best-effort so a cleanup failure does not replace the original upload error or cancellation result.
- Update extension, package, side-panel, and native-host version metadata to 0.8.2.

### Tests
- Add a regression check that `WindowsFileManagement` declares its own `TryDeleteFile` helper.

## 0.8.1 - 2026-12-16

### Native protocol
- Bump the native messaging protocol to version 2 because directory paging now uses opaque streaming cursors instead of numeric offsets. Older native hosts are rejected during the handshake until rebuilt with `Start.bat`.

### Fixed
- Fix native directory listing timeouts on large Windows folders by replacing full-directory materialization and sorting with lazy, cursor-based enumeration.
- Return bounded directory pages without waiting for every item in the folder to be enumerated.
- Add expiring native directory cursors and a bounded active-session cache.
- Add cursor cleanup when users refresh or navigate away from a native directory.
- Increase the directory-list request timeout to accommodate slow or removable Windows storage.
- Report the number of loaded items until the stream reaches the end and an exact total is known.

### Security and resource limits
- Resolve every browsed directory through the registered-root path resolver.
- Preserve reparse-point visibility without following linked directories.
- Limit a single page to 5,000 raw filesystem entries examined and each directory to 100,000 visible entries.
- Limit active directory cursor sessions to 32 and expire idle sessions after five minutes.

## [0.8.0] - 2026-12-16

### Added
- Add a Windows-native folder creation action to the directory toolbar.
- Add selected-item actions for Open in Windows, Properties, Rename, Move, and Move to Recycle Bin.
- Add a live Windows properties dialog for item type, location, size, timestamps, content type, hidden status, read-only status, and reparse-point status.
- Add native create-folder, rename, move, and delete-to-Recycle-Bin operations under registered roots.
- Add bounded chunked native file upload for drag-and-drop into the current Windows directory (320 KiB chunks, 256 MiB per file, up to 100 files per drop).
- Add upload staging, cancellation cleanup, automatic non-overwriting filename selection, and hide temporary upload files from directory listings.
- Correct the Windows path-separator normalization used in the upload completion response.

### Improved
- Connect existing Phase 3 metadata, open, reveal, clipboard, read, ZIP creation, and ZIP extraction operations to clear native UI actions.
- Remap Favorites and Recents when items are renamed or moved, and remove references for successfully deleted items.
- Confirm destructive actions in PocketFiles and send deletions to the Windows Recycle Bin rather than permanently deleting items.
- Prevent overwrites for rename/move and reject overlapping selections or moving a folder into itself.
- Update the native host handshake and extension metadata to version 0.8.0.

### Tests
- Add native workflow tests for provider requests, chunked upload, UI wiring, capability flags, and mutation safety contracts.

## [0.7.5] - 2026-12-16

### Fixed
- Prevent native directory pagination from requesting the first page again after the final page has been reached. The native provider clears its continuation cursor on the final page, so treating a null cursor as offset zero could repeatedly reload results when scrolling near the bottom.
- Apply a shared paging guard for exhausted directories, active page requests, active searches, and non-directory views.
- Remove pagination side effects from virtual-window rendering; only the scroll handler can request another page, preventing duplicate requests from render plus scroll events.

### Improved
- Coalesce high-frequency wheel, touch, and trackpad scroll events into one virtual-list render per animation frame.
- Keep visible-window virtualization independent from asynchronous paging so scrolling remains responsive while additional entries load.
- Update extension and package metadata to version 0.7.5.

### Tests
- Add regression coverage for exhausted-page guards and single-source scroll paging.

## [0.7.4] - 2026-12-16

### Changed
- Replace the Windows Search mode dropdown with two directly selectable segmented buttons: **Names** and **Names + content**.
- Add clear selected-state styling, pressed-state accessibility attributes, keyboard focus indication, and compact responsive layout for narrow side panels.
- Preserve the existing search mode values and native provider request behavior; selecting a mode immediately reruns the current query.
- Keep **Names** selected by default and preserve that choice while switching between native UI states during the current side-panel session.
- Update extension, package, and side-panel version metadata to 0.7.4.

### Tests
- Add regression coverage confirming the search-mode control uses accessible buttons rather than a select element and that both modes continue routing through the native search provider.

## [0.7.3] - 2026-12-16

### Fixed
- Fix Windows native host compilation failure caused by calling the generated `System.Windows.Forms.ApplicationConfiguration` type from a console-subsystem Native Messaging host.
- Keep the native host as `OutputType=Exe` so Chrome can communicate over standard input/output, and initialize WinForms directly with `Application.SetHighDpiMode`, `Application.EnableVisualStyles`, and `Application.SetCompatibleTextRenderingDefault`.
- Preserve the STA startup required by the native folder picker and clipboard operations.
- Update extension, package, side-panel, and native host version metadata to 0.7.3.
- Update the folder-picker startup regression test to assert the supported direct WinForms initialization sequence.

## [0.7.2] - 2026-12-16

### Fixed
- Prevent browser folder-picker `DOMException` by separating Windows-native and browser picker flows.
- Do not invoke `showDirectoryPicker()` after an asynchronous Native Messaging handshake, which can consume Chromium transient user activation.
- Add an explicit **Use browser picker** fallback button that invokes the browser picker directly from its own click gesture.
- Keep Windows-native folder selection as the primary path and preserve the active root when native selection is cancelled or fails.
- Improve folder-selection diagnostics with error name, message, native error code, and stack details in the console.

## 0.7.1 - Folder picker reliability fix

- Route the primary folder action consistently through the native-first folder selection flow.
- Prevent an old browser directory handle with denied permission from intercepting the user's request to choose a new Windows folder.
- Add visible busy and status feedback while the native folder picker is opening.
- Preserve the previously active folder when the user cancels folder selection.
- Give the Windows folder picker an explicit top-most owner window so it does not open behind the browser side panel.
- Initialize Windows Forms at native-host startup for reliable native dialog and clipboard operation setup.

Notable user-facing changes are recorded here. This file records the original `0.4.2` browser-mode baseline and the `0.5.0`/`0.6.x` Windows native integration work. Earlier release dates and version-by-version details were not present in the supplied project materials, so they are not inferred here.

## 0.7.0 — Native File Operations, Phase 3

### Windows native file operations
- Add direct file/folder metadata retrieval from Windows, including size, timestamps, extension, hidden/read-only state, and a MIME hint.
- Add `openFile` to open a validated item with its Windows default application and `revealInExplorer` to show an item in File Explorer.
- Add native `CF_HDROP` clipboard copy so selected files and folders can be pasted into File Explorer without reading their contents into the extension.
- Add bounded chunked file reads (maximum 480 KiB raw per native-messaging response) and route Windows previews and downloads through the native provider.
- Add native ZIP creation in the current directory, with unique archive names and reparse-point skipping.
- Add native ZIP extraction into a unique new subfolder, with path traversal/absolute-path rejection, Unix symbolic-link and Windows reparse-point rejection, reserved-device-name validation, no-overwrite behavior, a 20,000-entry cap, and a 1 GiB expanded-size cap.

### Side-panel integration
- Enable Copy, ZIP creation, ZIP extraction, and Save in Windows native mode.
- Add a selected-item **Show in File Explorer** action.
- Add **Open in Windows** to the native file preview dialog.
- Use Windows metadata and chunked native file reading for previews and downloads instead of browser-managed file handles.
- Keep the browser File System Access mode and its existing operations as a fallback.

### Security and compatibility
- Add a shared approved-root path resolver for native file operations; reject absolute paths, traversal segments, invalid path segments, and child reparse points.
- Keep Native Messaging payloads below the 1 MB frame limit by reading files in bounded chunks.
- Advertise Phase 3 operations and limits through native host capability detection.
- Update the extension and native host version to 0.7.0.

### Tests
- Add provider contract tests for metadata, open/reveal, clipboard, ZIP operations, and chunked reads.
- Add contract checks for native operation dispatch, path confinement, ZIP safety limits, and side-panel routing.

## 0.6.1 — Unindexed filename search fallback

### Fixed
- Fix missing filename results for files that exist under an approved folder but are absent from Windows Search `SystemIndex` (including common build output folders such as `obj/`).
- Keep Windows Search as the primary filename search source, then supplement exact-looking filename queries and zero-hit queries with a bounded, on-demand filesystem scan of the selected root.
- Fall back to live filename searching when the Windows Search provider/service is unavailable; indexed-content mode still reports the Windows Search error because live filename scanning cannot search file contents.
- Merge and deduplicate indexed and live results, preferring current filesystem metadata, and expose the actual search source in the PocketFiles status line.
- Limit live fallback to 500,000 entries or 30 seconds per request and show a partial-scan status when a safety limit is reached.
- Continue enforcing registered-root boundaries and never follow child reparse points during fallback traversal.

## 0.6.0 — Windows Search Integration, Phase 2

### Windows Search
- Query the local Windows Search `SystemIndex` catalogue through the Windows Search OLE DB provider and `ISearchQueryHelper`.
- Add filename/name searches and indexed-content searches using `System.Search.Contents` as a query restriction where Windows has indexed content.
- Restrict search results to the active approved root using a recursive Windows Search `SCOPE` predicate.
- Map Windows Search rows into root-relative PocketFiles file records with name, type, size, and modification time.
- Return result batches of up to 100 and cap a search at 5,000 results.
- Run search requests asynchronously in the native host so new queries can cancel pending work; attempt `OleDbCommand.Cancel()` and check cancellation while reading results.
- Route native-mode search through `WindowsProvider` and the Windows Search host rather than `search-worker.js`; retain browser search as fallback.

### Installation and docs
- Add root-level `Start.bat` to prompt for the extension ID and build/register the host through the installer.
- Use a process-scoped PowerShell execution-policy bypass so setup does not require a persistent policy change.
- Update setup, search limitations, security model, troubleshooting, and project structure documentation.

### Tests
- Add contract tests for Windows Search provider requests, result mapping, query modes, cancellation wiring, COM/OLE DB implementation markers, and automated setup.

## 0.5.0 — Windows Native Integration, Phase 1

### Native Windows foundation
- Add `com.pocketfiles.native`, a C#/.NET 10 Native Messaging host with length-prefixed JSON frames, request correlation, structured errors, and a versioned handshake.
- Add capability detection, a native Windows folder picker, approved-root registration and persistence under `%LOCALAPPDATA%\PocketFiles`.
- Add root listing/removal operations and paged immediate-child directory enumeration with file type, size, and modification metadata.
- Confine listing requests to registered roots, reject traversal segments, and block navigation through child reparse-point directories.
- Add `native-bridge.js`, `file-provider.js`, and `providers/windows-provider.js` to separate native transport and filesystem access from the side-panel UI.
- Prefer the Windows provider on Windows when its native host is installed; retain the existing browser File System Access path as fallback.
- Connect the side panel to live Windows directory listings for navigation, breadcrumbs, Refresh, and scroll paging without building the IndexedDB file catalogue.
- Disable search and file operations that are not implemented by Phase 1 while native mode is active.
- Add Windows host build/install/uninstall scripts and setup/security documentation.

### Tests
- Add native protocol/provider contract tests; all existing browser-mode regression tests remain in place.

## Unreleased

### Runtime fixes
- Fix a side-panel module parse error in the file drag-start handler by resolving already-rendered records synchronously from the resident record cache; this allows startup event binding and restores Connect Folder, search-scope and theme controls.

### Interface and selection
- Use one cycling search-scope button that changes between **Discover** and **Entire folder** when tapped.
- Add a master checkbox beside the selected-item count to select or clear all currently visible entries; animate the selection toolbar smoothly as it appears and collapses.
- Make row clicks toggle file and folder selection while multi-selection is active; normal folder opening and file previews resume after the selection is cleared.
- Disable drag initiation and hover-based file prefetch during multi-selection to avoid conflicts with selection clicks.

### Indexing and search
- Replace automatic recursive discovery with immediate-child directory-surface discovery during normal browsing; unopened nested directories are not traversed.
- Hydrate file size, modification date, and MIME type only for visible virtualized rows, with at most three concurrent metadata reads and a five-minute freshness window.
- Add **Discovered** and **Entire folder** search scopes. Entire-folder search explicitly traverses nested directories, reports folder and entry progress, supports cancellation, preserves successful discoveries, and reuses completed scans for five minutes.
- Persist metadata-hydration and per-directory scan timestamps in IndexedDB; later progressive catalogue paging adds an indexed schema migration.
- Move substring search into a dedicated Web Worker backed by an inverted trigram index, with a scan fallback for one- and two-character queries.
- Keep file contents out of the persistent index and retain the existing File System Access API permission flow.
- Provide a direct **Reconnect folder** action that requests permission from the saved directory handle in response to a user gesture, then resumes lazy directory discovery without requiring the user to pick the same folder again.
- Open a clicked folder through its discovered directory handle first, resolve navigation using cached descendant handles, and retry with a fresh root-relative lookup if a cached handle has become stale.
- Show an immediate **Connecting…** state, progress indicator, and accessible live status while reconnecting a saved folder and checking its discovered directory surface.
- Keep cached browsing and search available while filesystem access is unavailable; gate operations that need live file access until permission is restored.
- Avoid retaining a `File` object for every indexed file; retrieve file data on demand and keep a small hover-prefetch cache only for drag-and-drop.
- Initialize the search worker only when a user performs a search, update an active worker incrementally, and reduce duplicate searchable text and temporary trigram-intersection allocations.
- Virtualize list and grid results so only visible rows plus a small overscan window are mounted, while preserving the full result count and accessible item positions.
- Add progressive catalogue restoration: load the first 100 entries for the active directory, then page further entries from IndexedDB as the user scrolls.
- Add a compound root/parent/sort IndexedDB index (database version 4) and migrate existing records in place so a single directory can be paged without loading the full root catalogue.
- Stream directory discovery in 200-entry batches; merge fetched list pages with a linear ordered merge instead of repeatedly sorting the entire resident list.
- Keep full-folder discovery incremental, throttle progress updates, and batch updates to an already-built search worker; initialize the worker from bounded IndexedDB chunks when it is first needed.
- Guard directory-page requests with generation tokens so a late response from a previous folder cannot replace the current folder's entries.
- Serialize current-folder refreshes and explicit whole-tree discovery for the same directory so overlapping scans cannot invalidate each other's scan markers or remove valid records.
- Delegate row selection, open, favorite, download, hover-prefetch, drag, and breadcrumb events to stable containers instead of wiring listeners to each rendered row.

## 0.4.2

### Features and behavior
- Local-first file hub presented in the browser side panel.
- User-selected folder access and recursive indexing without an artificial 10,000-item cap.
- File and folder search, breadcrumbs, All files / Recent / Favorites views.
- Image, PDF, and text-based previews.
- List and grid layouts, multi-selection, ZIP creation, ZIP extraction, Save/download, and supported drag-and-drop workflows.
- Optional Desktop Bridge for native operating-system file clipboard Copy.
- Local persistence for folder handles and user preferences.

### Interface
- Compact headline and simplified action controls.
- Theme control uses a button rather than a dropdown.
- Grid selection control positioned at the lower-right of file cards.
- ZIP, Copy, and Save controls use icon-focused presentation.

### Reliability and setup
- Indexing handles inaccessible nested items without stopping the entire scan.
- Native Copy reports when the Desktop Bridge is unavailable rather than silently substituting a ZIP download.
- Added Windows, macOS, and Linux Desktop Bridge installers and setup documentation.
- Added detailed `guide.md` instructions for unpacked installation, folder connection, native bridge setup, and troubleshooting.

### Documentation
- Added project introduction and feature overview.
- Added contribution, security, license, and changelog documentation.

## Notes

- The extension manifest version is `0.7.1`.
- Browser-mode file Copy uses the optional Desktop Bridge; Windows native mode copies approved-root paths directly to the Windows clipboard through `com.pocketfiles.native`.
- Browser-mode ZIP extraction supports its documented Store/Deflate format subset. Native-mode ZIP operations use .NET ZIP support; encrypted archives are not supported.
