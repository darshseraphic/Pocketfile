# Changelog

Notable user-facing changes are recorded here. This file summarizes the PocketFiles `0.4.2` project snapshot and the changes documented during its preparation. Earlier release dates and version-by-version details were not present in the supplied project materials, so they are not inferred here.

## Unreleased

### Indexing and search
- Replace recursive background indexing with on-demand directory-surface discovery: connecting a root lists its immediate entries, and nested directories are inspected only when opened.
- Persist each visited directory's scan timestamp and direct-child records independently, with a version 3 IndexedDB migration that backfills parent paths without discarding existing cached records.
- Refresh and reconcile only the currently open directory; deleting or replacing a discovered directory invalidates its cached descendants so stale paths are not retained.
- Clarify that search covers previously discovered folders and files; opening a folder makes its contents available to local search.
- Persist the selected folder's file and directory metadata in IndexedDB, scoped to the selected root.
- Display saved directory contents before checking the currently open directory on startup, navigation, or refresh.
- Reconcile new, modified, renamed, and deleted entries within the directory surface being checked; stale descendants are invalidated when a directory is removed or replaced.
- Limit concurrent file metadata reads to four and retain cached records for entries or nested folders that are temporarily unavailable.
- Move substring search into a dedicated Web Worker backed by an inverted trigram index, with a scan fallback for one- and two-character queries.
- Keep file contents out of the persistent index and retain the existing File System Access API permission flow.
- Restore the saved metadata catalogue before checking the selected folder's current permission state, so a browser permission prompt does not hide cached results.
- Provide a direct **Reconnect folder** action that requests permission from the saved directory handle in response to a user gesture, then resumes reconciliation without requiring the user to pick the same folder again.
- Show an immediate **Connecting…** state, progress indicator, and accessible live status while reconnecting a saved folder and reconciling its cached index.
- Keep cached browsing and search available while filesystem access is unavailable; gate operations that need live file access until permission is restored.
- Reuse a directory surface when it was checked successfully within the previous five minutes; re-opening it after that window or selecting Refresh triggers a new check of that directory only.
- Avoid retaining a `File` object for every indexed file; retrieve file data on demand and keep a small hover-prefetch cache only for drag-and-drop.
- Initialize the search worker only when a user performs a search, update an active worker incrementally, and reduce duplicate searchable text and temporary trigram-intersection allocations.
- Virtualize list and grid results so only visible rows plus a small overscan window are mounted, while preserving the full result count and accessible item positions.
- Build a sorted parent-directory-to-children lookup with each catalogue rebuild, avoiding a full-catalogue filter when navigating between folders.
- Delegate row selection, open, favorite, download, hover-prefetch, drag, and breadcrumb events to stable containers instead of wiring listeners to each rendered row.

## 0.4.2

### Features and behavior
- Local-first file hub presented in the browser side panel.
- User-selected folder access and on-demand discovery of browsed directory surfaces, without an artificial item-count cap.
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

- The extension manifest version is `0.4.2`.
- Native file Copy requires the optional Desktop Bridge to be installed and registered for the correct browser extension ID.
- ZIP handling is classic ZIP; encrypted archives and ZIP64 archives are not supported by the included extractor.
