# Security

PocketFiles is designed to keep file access local and to limit native filesystem operations to folders that the user explicitly approves.

## Security model

- **Browser mode:** The browser's File System Access API asks the user to select a folder and grant access. The selected browser-managed handle and metadata catalogue are stored in IndexedDB on this device. The index contains discovered names, relative paths, entry types, and handles; it does not store file contents.
- **Windows native mode:** The extension connects to `com.pocketfiles.native` through Chromium Native Messaging. The native host opens a Windows folder picker and registers only the folder the user selects. Approved root paths and generated root IDs are saved in `%LOCALAPPDATA%\PocketFiles\native-roots.json` for the current Windows user. PocketFiles stores the last active root ID in extension-local storage. Native directory listing is live and does not build or use the browser-mode IndexedDB file catalogue.
- **Windows Search:** Native search queries the local `SystemIndex` catalogue through `ISearchQueryHelper` and the Windows Search OLE DB provider. Queries are restricted to the active user-approved root using a recursive `SCOPE` restriction. Search is local; PocketFiles does not send query strings, filenames, file metadata, or file content to a remote service. The host returns selected metadata only. `System.Search.Contents` is a query-only property and is not selected or returned as file content.
- **Path confinement:** Native browsing and search requests identify a registered root ID. Browsing accepts root-relative paths, rejects absolute paths and traversal segments, and does not follow child symbolic links, junctions, or other reparse-point directories. Search query results are independently checked and filtered to remain inside the active root before being returned. Registered roots are local to the current Windows user, not system-wide grants.
- **Protocol:** The host uses length-prefixed JSON messages over stdin/stdout, validates request IDs and method names, caps inbound and outbound messages at 1 MB, and returns structured errors. Search runs away from the input loop so `cancelSearch` can be received while a query is running. Standard output is reserved for protocol frames.
- **Permissions:** The host runs as the current user and does not request administrator privileges. The Native Messaging manifest allows only the exact PocketFiles extension ID used during installation. The extension declares `storage`, `sidePanel`, and `nativeMessaging`; it does not declare website host permissions.
- **Network:** The native host makes no network requests at runtime. The installer may contact NuGet during `dotnet publish` to restore the `System.Data.OleDb` build dependency.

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
