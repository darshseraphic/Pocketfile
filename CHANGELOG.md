# Changelog

Notable user-facing changes are recorded here. This file records the original `0.4.2` browser-mode baseline and the `0.5.0`/`0.6.x` Windows native integration work. Earlier release dates and version-by-version details were not present in the supplied project materials, so they are not inferred here.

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

- The extension manifest version is `0.6.1`.
- Native file Copy requires the optional Desktop Bridge to be installed and registered for the correct browser extension ID.
- ZIP handling is classic ZIP; encrypted archives and ZIP64 archives are not supported by the included extractor.
