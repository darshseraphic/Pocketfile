# PocketFiles native operations audit

Audit baseline: **0.7.5**  
Implementation target: **0.8.0 — Native UI & Workflow Integration**

This audit was performed against the 0.7.5 project source, not inferred from earlier release notes.

## 1. 0.7.5 audit findings

| Native host operation | Provider method | 0.7.5 UI state | 0.8.0 result |
|---|---|---|---|
| `getMetadata` | `getMetadata` | Used by native preview/download flows; no dedicated full Properties action | Added a live Properties dialog with timestamps, size, type, content type, hidden/read-only and reparse-point flags |
| `openFile` | `openFile` | Available from the preview dialog only | Added a selected-file **Open in Windows** action |
| `revealInExplorer` | `revealInExplorer` | Already connected to the selection toolbar for one selected item | Retained and documented as **Reveal** |
| `copyToClipboard` | `copyToClipboard` | Already connected to the selection toolbar in native mode | Retained; uses Windows `CF_HDROP` clipboard data |
| `readFileChunk` | `readFile` | Already used by previews and downloads | Retained; reads remain bounded and chunked |
| `createZip` | `createZip` | Already connected to the selection toolbar | Retained as native ZIP creation |
| `extractZip` | `extractZip` | Already connected for a selected `.zip` file | Retained as native ZIP extraction |
| Create folder | — | Not implemented | Added native operation and directory-toolbar button |
| Rename | — | Not implemented | Added native operation and selection action |
| Move | — | Not implemented | Added native multi-item move action with root-relative destination |
| Delete | — | Not implemented | Added confirmation and native Recycle Bin operation |
| Upload dropped files | — | Native drop handler did not provide a native write path | Added bounded chunked file-write protocol and native drop handling |

### Main integration gaps found in 0.7.5

- Metadata existed in the native host and provider, but the interface did not expose the complete property set in a dedicated dialog.
- Direct native opening was available from preview only, not directly from a selected file.
- Create-folder, rename, move, and delete operations were missing from both the native host dispatcher and the provider.
- Dragging files onto a native directory had no native write implementation.
- Reveal, clipboard copy, chunked reads, and ZIP operations were already wired to native actions; these were retained rather than duplicated.

## 2. 0.8.0 implementation

### Native host operations added

- `createFolder`
- `renameItem`
- `moveItems`
- `deleteItems`
- `beginFileWrite`
- `appendFileWriteChunk`
- `finishFileWrite`
- `cancelFileWrite`

### Native UI actions added

- **New folder** in the directory toolbar.
- **Open in Windows** for one selected file.
- **Properties** for one selected file or folder.
- **Rename** for one selected item.
- **Move** for one or more selected items.
- **Move to Recycle Bin** for selected items, after confirmation.
- Drag-and-drop upload to the currently open native directory.

### Safety limits and behavior

- Every mutation resolves source and destination paths beneath a user-approved root.
- Child symbolic links, junctions, and other reparse points are not traversed by the path resolver.
- Rename and move do not overwrite existing destinations.
- Multi-item move rejects parent/child selections and moving a folder into itself; it attempts to roll back items already moved if a later move fails.
- Delete uses the Windows Recycle Bin and reports per-item failures.
- Uploads use temporary files in the destination directory and only publish the destination filename after all declared bytes arrive.
- Upload chunks are capped at 320 KiB; each file is capped at 256 MiB; a single drop is capped at 100 files in the UI.
- Upload name conflicts receive an available numbered filename rather than overwriting an existing file.

## 3. Known follow-up work

The following are intentionally not claimed as complete in 0.8.0:

- A graphical destination-folder browser for Move; the current dialog accepts a root-relative path such as `Documents/Archive`.
- Visible cancellation controls for long-running ZIP, extract, move, and delete operations. Upload has chunk-level cancellation support in the provider but no dedicated Cancel button yet.
- Detailed byte/file progress for ZIP creation and extraction. Upload progress is shown in the side-panel footer.
- Native end-to-end tests on Windows, including actual shell opening, clipboard paste, Recycle Bin behavior, filesystem mutation, and upload.
- Windows C# compilation in the development environment used to prepare this package. The host must be rebuilt on Windows with the project's .NET 10 SDK using `Start.bat`.

## 4. Verification performed for this package

- Node.js syntax checks for the modified JavaScript modules.
- Automated provider, UI wiring, pagination, regression, and native-operation contract tests.
- Static inspection of native host dispatch, capability declarations, root path validation, overwrite checks, and upload size/chunk limits.
- ZIP archive integrity check.

Automated JavaScript tests do not replace compiling or exercising the C# host on Windows. See `native-host/windows/README.md` for installation and verification steps.
