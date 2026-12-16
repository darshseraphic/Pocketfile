# PocketFiles 0.9.0 — Phase 5 Cleanup Report

## Audit baseline: PocketFiles 0.8.5

The source audit found three main areas of Windows/browser coupling:

1. `sidepanel.js` statically imported `index-db.js` and `indexer.js`. The browser database module was therefore evaluated whenever the side panel loaded, even when Windows was the active provider.
2. Startup attempted to restore a browser folder whenever a native root was not already active. That meant a working native host with no saved Windows root could still cause the browser catalogue to open before the user selected a provider.
3. Generic path resolution used the browser IndexedDB catalogue for records that could originate from Windows. Favorites/Recents also shared one settings key across both providers, so the data did not identify which provider owned an entry.

## Phase 5 implementation

### 1. Lazy browser services and native-mode boundaries

- Replace static imports of `index-db.js` and `indexer.js` with lazy module loaders.
- Load the browser indexer only after a browser folder has been selected or an existing browser folder is actually restored.
- Create `search-worker.js` only when a browser-mode search needs it.
- Make native-first startup skip browser-root restoration while the Windows host is available.
- Keep **Use browser picker** visible while Windows mode is active, so users can deliberately switch providers.
- Add defensive native-mode guards to browser catalogue/index entry points: `indexRoot()`, `loadDirectorySurface()`, directory-surface persistence, `discoverEntireFolder()`, search-worker startup, IndexedDB search fallback, paged browser search, and visible-metadata hydration.
- Keep Windows directory listing, search, selected-path metadata lookup, previews, and file actions on the Windows provider path.

### 2. IndexedDB schema v5

- Add a `providerState` object store for browser-provider state.
- Copy legacy `handles.root` and `handles.root-id` values into `browser.root` and `browser.root-id` only when the new keys are absent.
- Use the `oldVersion` value from the `IDBVersionChangeEvent` and run the provider migration only for upgrades from a schema older than v5.
- Preserve the original handle keys, existing catalogue rows, and metadata. The migration does not delete or clear existing user data.
- Label existing and newly persisted catalogue rows as `provider: browser`.
- Keep the existing root/parent/sort compound index and cursor-based paging API.
- Avoid repeating the record-catalogue migration during future schema upgrades, and avoid overwriting a newer browser root with a stale legacy handle.

### 3. Provider-scoped preferences

- Store browser and Windows Favorites/Recents under separate keys.
- Older releases stored those values in shared keys and did not record their source provider. A one-time migration copies ambiguous legacy values into both provider scopes so either previous provider retains the user's saved entries.
- A migration marker prevents those legacy values from being copied again after the user changes or clears provider-specific preferences.
- Subsequent Favorites/Recents writes are isolated to the active provider.

### 4. Installer and upgrade safety

- Improve `Start.bat` with project-file checks, extension-ID validation, and Chrome/Edge selection. The script invokes PowerShell with a process-scoped execution-policy bypass and does not change the machine's execution policy.
- Validate the native host project and .NET 10 SDK before publishing.
- Continue publishing into unique side-by-side release directories so an already-running native host executable is not overwritten.
- Verify the generated Native Messaging manifest and registry registration after the new executable has been built.
- Back up and restore the previous manifest on registration/verification failure.
- Also restore the previous registry default value, or remove a newly created key, if the installer transaction fails.
- Retain registered roots and previous native-host releases according to the existing cleanup policy.

## Audit matrix after the change

| Area | Windows-native mode | Browser mode |
|---|---|---|
| Provider selection | Windows provider | Browser File System Access provider |
| Directory listing | Live native listing with cursor paging | Browser handle enumeration and IndexedDB paging |
| Search | Windows Search plus bounded filename fallback | Browser search worker over discovered catalogue entries |
| Persistent file catalogue | Not created or consulted | Retained in IndexedDB |
| Directory indexing | Not run | Immediate-child discovery and explicit entire-folder discovery |
| File metadata | Retrieved from Windows when needed | Hydrated from browser file handles |
| Favorites/Recents | Provider-specific extension-storage keys | Provider-specific extension-storage keys |
| Native file operations | Native host | Existing browser-supported operations |

## Files changed

- `sidepanel.js` — lazy module boundaries, provider-specific preferences, native-mode guards, explicit provider switching.
- `index-db.js` — non-destructive IndexedDB v5 migration and provider-scoped state store.
- `Start.bat` — validated, self-guided Chrome/Edge installer entry point.
- `native-host/windows/Install-NativeHost.ps1` — preflight, manifest/registry verification, and rollback.
- `native-host/windows/NativeOperations.cs` — handshake host version aligned to 0.9.0; protocol and capabilities remain unchanged.
- `manifest.json`, `package.json`, `CHANGELOG.md` — release metadata.
- `README.md`, `guide.md`, `security.md`, `native-host/windows/README.md` — architecture, migration, security, and installation documentation.
- `tests/index-db.test.mjs`, `tests/native-installer.test.mjs`, `tests/native-workflow.test.mjs`, `tests/phase5-cleanup.test.mjs` — regression coverage.

## Validation boundaries

- Node.js automated tests: **118 passed, 0 failed**.
- JavaScript syntax checks: passed for all project `.js` files.
- JSON parsing: passed for `manifest.json` and `package.json`.
- ZIP packaging integrity: checked after archive creation.
- This environment is Linux and has neither the Windows .NET SDK nor PowerShell. Therefore, the C# host was not rebuilt here and the PowerShell installer was not executed. Windows build, Native Messaging, registry rollback, and real-browser mode-switch testing still need to be verified on a Windows machine.

## Retained by design

`indexer.js`, `index-db.js`, and `search-worker.js` remain in the package because browser mode still depends on them. Phase 5 isolates these modules; it does not remove browser compatibility or delete existing browser catalogue data. Windows Search coverage and the bounded live filename fallback are unchanged.
