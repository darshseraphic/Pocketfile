# PocketFiles 1.4.5 — Guided Setup Fix

This release fixes the setup flow when an older `Start.bat` or `Setup-PocketFiles.ps1` is still present in the project directory.

## Important: replace both installer files together

Copy these two files from this release into the existing PocketFiles project folder, replacing the old copies:

- `Start.bat`
- `Setup-PocketFiles.ps1`

Keep the project at the same path used by Chrome/Edge for **Load unpacked**, so the extension ID remains associated with that folder. Do not run an older `Start.bat` from another extracted folder.

## Verify the correct script is running

The new terminal banner must say:

`POCKETFILES 1.4.5 - GUIDED SETUP`

It also prints the absolute `Start.bat` path and project folder. If the banner still says 1.4.3 or 1.4.4, the old batch file is still being run.

## Expected interaction

1. Select Chrome or Edge.
2. Read the verbose dependency checks.
3. Confirm Developer mode is enabled. The script prints `chrome://extensions/` or `edge://extensions/`; it does not open the browser.
4. Confirm the ZIP has been extracted.
5. Open the printed extensions URL manually, enable Developer mode, click **Load unpacked**, select the exact folder printed by setup, then return to the setup terminal.
6. Press Enter. The prompt uses direct console input and advances to the Extension ID field.
7. Enter the 32-character extension ID. A malformed or detected-mismatched ID is rejected and requested again.
8. The setup downloads/verifies the matching precompiled Native Host and registers it for the selected browser.

## Browser behavior

The installer does not start Chrome or Edge, navigate to an extension page, or bring up a browser window. It prints the correct URL and waits for the user to open it.

## Troubleshooting

- **Still see 1.4.3 / 1.4.4:** You are running a stale `Start.bat`. Replace both installer files in the path printed by the new archive and run that exact file.
- **Enter does nothing:** Confirm the console is not being run with redirected input. Double-click `Start.bat` from File Explorer or run it in a normal interactive Command Prompt. The PowerShell script checks for redirected input and reports a clear error.
- **No Extension ID prompt:** In 1.4.5, pressing Enter at the Load unpacked prompt always advances to the Extension ID verification step. If the ID is not found in browser profile metadata, you can enter it manually and confirm the ID displayed on the PocketFiles extension card.
- **Wrong ID:** The script validates Chromium's 32-character `a`–`p` ID format and, when browser profile metadata is readable, verifies that the ID belongs to the exact project path.
