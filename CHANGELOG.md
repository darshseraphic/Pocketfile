# Changelog

Notable user-facing changes are recorded here. This file summarizes the PocketFiles `0.4.2` project snapshot and the changes documented during its preparation. Earlier release dates and version-by-version details were not present in the supplied project materials, so they are not inferred here.

## Unreleased

### Interface and selection
- Use one cycling search-scope button that changes between **Discover** and **Entire folder** when tapped.
- Add a master checkbox beside the selected-item count to select or clear all currently visible entries; animate the selection toolbar smoothly as it appears and collapses.
- Make row clicks toggle file and folder selection while multi-selection is active; normal folder opening and file previews resume after the selection is cleared.
- Disable drag initiation and hover-based file prefetch during multi-selection to avoid conflicts with selection clicks.

### Indexing and search
- Replace automatic recursive discovery with immediate-child directory-surface discovery during normal browsing; unopened nested directories are not traversed.
- Hydrate file size, modification date, and MIME type only for visible virtualized rows, with at most three concurrent metadata reads and a five-minute freshness window.
- Add **Discovered** and **Entire folder** search scopes. Entire-folder search explicitly traverses nested directories, reports folder and entry progress, supports cancellation, preserves successful discoveries, and reuses completed scans for five minutes.
- Persist metadata-hydration and per-directory scan timestamps additively in IndexedDB without changing the database version.
- Move substring search into a dedicated Web Worker backed by an inverted trigram index, with a scan fallback for one- and two-character queries.
- Keep file contents out of the persistent index and retain the existing File System Access API permission flow.
- Provide a direct **Reconnect folder** action that requests permission from the saved directory handle in response to a user gesture, then resumes lazy directory discovery without requiring the user to pick the same folder again.
- Open a clicked folder through its discovered directory handle first, resolve navigation using cached descendant handles, and retry with a fresh root-relative lookup if a cached handle has become stale.
- Show an immediate **Connecting…** state, progress indicator, and accessible live status while reconnecting a saved folder and checking its discovered directory surface.
- Keep cached browsing and search available while filesystem access is unavailable; gate operations that need live file access until permission is restored.
- Avoid retaining a `File` object for every indexed file; retrieve file data on demand and keep a small hover-prefetch cache only for drag-and-drop.
- Initialize the search worker only when a user performs a search, update an active worker incrementally, and reduce duplicate searchable text and temporary trigram-intersection allocations.
- Virtualize list and grid results so only visible rows plus a small overscan window are mounted, while preserving the full result count and accessible item positions.
- Build a sorted parent-directory-to-children lookup with each catalogue rebuild, avoiding a full-catalogue filter when navigating between folders.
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

- The extension manifest version is `0.4.2`.
- Native file Copy requires the optional Desktop Bridge to be installed and registered for the correct browser extension ID.
- ZIP handling is classic ZIP; encrypted archives and ZIP64 archives are not supported by the included extractor.
