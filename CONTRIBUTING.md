# Contributing to PocketFiles

Thank you for considering a contribution. PocketFiles is intended to be improved in the open, and bug reports, documentation fixes, focused pull requests, accessibility improvements, and provider or Windows integration work are welcome.

PocketFiles is licensed under the [MIT License](LICENSE.txt). You may use, modify, fork, and redistribute the project under the terms of that license. Contributions submitted to this repository are offered under the same license; by submitting a pull request, you confirm that you have the right to contribute the changes and agree that they may be distributed under the MIT License.

## Before you start

1. Read the [README](README.md) to understand the provider architecture.
2. Read the [user guide](guide.md) and [security notes](security.md) when changing user-facing or native filesystem behavior.
3. Search existing issues and pull requests before starting larger work.
4. For a substantial feature or architecture change, open an issue first so the intended behavior can be discussed.

## Development setup

- Node.js 20 or later for JavaScript tests (CI uses Node.js 22).
- Windows 10/11 x64 for native-host development and integration tests.
- .NET 10 SDK for building the C# Native Host from source.
- Windows PowerShell 5.1 or PowerShell 7 for installer tests.

Install the unpacked extension by following the developer installation steps in the README. For a source build of the native host, run:

```powershell
.\native-host\windows\Install-NativeHost.ps1 -ExtensionId YOUR_EXTENSION_ID -Browser Chrome -BuildFromSource
```

The normal user installer downloads the precompiled release host and does not require the .NET SDK.

## Tests

Run the JavaScript regression suite on any supported development platform:

```bash
npm run test:js
```

Run the complete suite on Windows with .NET 10 installed:

```powershell
npm test
```

The Windows suite compiles/publishes the native host and exercises the real PowerShell installer using an isolated per-run registry location. JavaScript source-contract tests alone do not prove that the C# host compiles or that Windows registration works.

## Pull request guidelines

- Keep pull requests focused and explain the user problem being solved.
- Include reproduction steps for bug fixes and tests for changed behavior.
- Update `README.md`, `guide.md`, `security.md`, or `CHANGELOG.md` when behavior, setup, permissions, or security boundaries change.
- Preserve the distinction between Windows native mode and browser folder mode.
- Keep native filesystem paths root-confined and validate every new native operation in the C# host.
- Do not add arbitrary shell execution, hidden background access, or broader filesystem permissions.
- Do not commit build output, release binaries, credentials, signing certificates, API keys, or personal paths.
- Ensure the JavaScript tests pass. For changes to C#, PowerShell, or native installation, run the Windows test suite as well.

## Report bugs

Please include:

- PocketFiles version.
- Browser name and version.
- Windows version, when relevant.
- Whether Windows native mode or browser folder mode was active.
- Steps to reproduce, expected behavior, and actual behavior.
- Exact error text and relevant logs.

Remove private file names, personal directory paths, file contents, and other sensitive information before attaching screenshots or logs.

## Security issues

Please report suspected vulnerabilities privately using the contact method in [security.md](security.md), rather than publishing an exploit in a public issue.

## Code of conduct

Be respectful, constructive, and considerate. Critique code and ideas rather than people. Maintainers may close contributions that are abusive, discriminatory, or unrelated to the project.
