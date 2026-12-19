# Security

PocketFiles is designed to keep file access local and to limit native filesystem operations to folders that the user explicitly approves.

## Security model

- **Browser mode:** The browser's File System Access API asks the user to select a folder and grant access. The selected browser-managed handle and metadata catalogue are stored in IndexedDB on this device. The index contains discovered names, relative paths, entry types, and handles; it does not store file contents.
- **Windows native mode:** The extension connects to `com.pocketfiles.native` through Chromium Native Messaging. The native host opens a Windows folder picker and registers only the folder the user selects. Approved root paths and generated root IDs are saved in `%LOCALAPPDATA%\PocketFiles\native-roots.json` for the current Windows user. PocketFiles stores the last active root ID in extension-local storage. Native directory listing is live and does not build or use the browser-mode IndexedDB file catalogue.
- **Windows Search:** Native search queries the local `SystemIndex` catalogue through `ISearchQueryHelper` and the Windows Search OLE DB provider. Queries are restricted to the active user-approved root using a recursive `SCOPE` restriction. Search is local; PocketFiles does not send query strings, filenames, file metadata, or file content to a remote service. The host returns selected metadata only. `System.Search.Contents` is a query-only property and is not selected or returned as file content.
- **Path confinement:** Native browsing, search, metadata, file reads, opening, revealing, clipboard copy, ZIP creation, and ZIP extraction identify a registered root ID and use root-relative paths. The resolver rejects absolute paths, traversal segments, invalid Windows path segments, and child symbolic links, junctions, or other reparse points. Search results are independently checked and filtered to remain inside the active root. Registered roots are local to the current Windows user, not system-wide grants. The selected root itself is the user-approved boundary.
- **Clipboard boundary:** Native clipboard Copy publishes existing approved-root paths through the Windows `CF_HDROP` format and Shell copy-effect metadata. Paste reads only the current OS clipboard; it does not accept source paths from extension parameters. Pasted sources are copied (never moved), limited to 100 top-level items, 100,000 entries, and 10 GiB, and reparse points/device paths are rejected. Destination paths are resolved beneath the user-approved root, existing items are never overwritten, and partial results are rolled back on failure.
- **Native file operations:** `openFile` uses Windows shell association handling for a single validated item; `runExecutable` is a separate, constrained launch operation available only for `.exe`, `.com`, `.scr`, `.bat`, and `.cmd` files. It resolves the item beneath the approved root, invokes only the Windows Shell `open` verb, accepts no command-line arguments, and never requests the `runas` elevation verb. The side panel requires a user confirmation before calling it. Windows may still show its own UAC prompt if the selected program's manifest requires elevation. PowerShell scripts, MSI installers, shortcuts, and other file types are not enabled by the dedicated Run action. `revealInExplorer` launches File Explorer for a validated item. Clipboard copy writes only selected validated paths using the Windows file-drop clipboard format (`CF_HDROP`) and a copy-only Shell effect. Clipboard paste reads source paths only from the current OS clipboard and copies them into the selected approved root; it does not accept source paths supplied by extension parameters. Reads are chunked into 480 KiB payloads so each native-messaging response stays under the 1 MB frame limit. The side panel applies size caps before assembling a Blob/File in extension memory.
- **Native mutations and uploads:** folder creation, rename, move, delete, and chunked uploads accept only root-relative paths resolved beneath an approved root. Rename and move do not overwrite existing destinations; multi-item moves reject overlapping selections and attempt rollback after partial failure. Delete sends items to the Windows Recycle Bin. Uploads are staged as uniquely named temporary files in the chosen destination directory, limited to 320 KiB per chunk and 256 MiB per file, then moved into their final non-overwriting destination only after the declared byte count is received. The UI allows up to 100 dropped files per batch.
- **ZIP safety:** ZIP creation skips reparse-point items. Extraction writes into a new unique subdirectory, rejects absolute paths, `..`, invalid or reserved Windows path segments, Unix symbolic links and Windows reparse-point entries; does not overwrite existing files; and enforces entry-count and expanded-size limits. The extractor removes its newly created destination folder if extraction fails where safe to do so.
- **Protocol:** The host uses length-prefixed JSON messages over stdin/stdout, validates request IDs and method names, caps inbound and outbound messages at 1 MB, and returns structured errors. Search runs away from the input loop so `cancelSearch` can be received while a query is running. Standard output is reserved for protocol frames.
- **Permissions:** The host runs as the current user and does not request administrator privileges. The Native Messaging manifest allows only the exact PocketFiles extension ID used during installation. The extension declares `storage`, `sidePanel`, and `nativeMessaging`; it does not declare website host permissions.
- **Network:** The native host makes no network requests at runtime. Normal first-run setup downloads the version-matched, self-contained Native Host ZIP and its SHA-256 checksum from the PocketFiles GitHub Release over HTTPS, verifies the checksum, and then installs it. NuGet restore occurs only for optional developer source builds and CI. The release workflow requires SignPath Authenticode signing before publishing. Setup independently requires valid, Windows-trusted Authenticode signatures on its own script and the Native Host executable, requires both to use the same publisher-certificate thumbprint, and verifies the ZIP SHA-256 checksum. Unsigned, modified, invalid, untrusted, or differently signed files are rejected, with no user override.

## Use PocketFiles safely

- Approve only folders you intend to browse and search.
- Review the folder path in the Windows picker before confirming it.
- Keep the browser and Windows up to date.
- Treat downloaded files and ZIP archives from unknown sources as untrusted.
- Avoid sharing logs or screenshots that expose private paths or file names.
- Uninstall the Native Messaging registration when you no longer need native integration.

## Report a vulnerability

Please report suspected vulnerabilities privately to:

**Darshseraphic** — [Darsh.seraphic@gmail.com](mailto:Darsh.seraphic@gmail.com)

Include the affected version, browser and operating system, reproduction steps, potential impact, and relevant proof-of-concept details. Do not include credentials, private documents, or unrelated personal data.

Please do not publicly disclose an exploitable issue until the maintainer has had a reasonable opportunity to investigate it. No response or remediation timeframe is guaranteed.

## Scope

This policy describes the current project implementation and is not a guarantee that PocketFiles is free of vulnerabilities. Review the source and release notes before use.


## Provider isolation in 1.0.0

Windows-native mode does not open the browser IndexedDB catalogue or load the browser indexer. Browser handles and catalogue records are retained for browser mode and are migrated in place; the migration adds provider labels and copies legacy root state into a provider-scoped store without deleting user data. Windows file data remains accessed through registered native roots and is not mirrored into IndexedDB.
