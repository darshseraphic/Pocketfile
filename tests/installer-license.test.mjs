import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const [license, contributing, readme, guide, setup, installer, startBat, releaseWorkflow, manifest, publicSite, signPathConfig, rootEntries] = await Promise.all([
  read('LICENSE.txt'),
  read('CONTRIBUTING.md'),
  read('README.md'),
  read('guide.md'),
  read('Setup-PocketFiles.ps1'),
  read('native-host/windows/Install-NativeHost.ps1'),
  read('Start.bat'),
  read('.github/workflows/release-windows.yml'),
  read('manifest.json'),
  read('docs/index.html'),
  read('.signpath/artifact-configurations/windows-release.xml'),
  readdir(new URL('../', import.meta.url)),
]);

const app = JSON.parse(manifest);

test('project uses the standard MIT license and contribution rules permit forks and PRs', () => {
  assert.match(license, /^MIT License/m);
  assert.match(license, /Permission is hereby granted, free of charge/);
  assert.match(license, /modify,\s+merge,\s+publish,\s+distribute,\s+sublicense,\s+and\/or\s+sell\s+copies/);
  assert.match(contributing, /modify, fork, and redistribute/i);
  assert.match(contributing, /submitting a pull request/i);
  assert.doesNotMatch(license, /All Rights Reserved|prior written permission|proprietary source-available/i);
});

test('Start.bat runs the verbose, manual browser-guided setup without opening a browser', () => {
  assert.match(startBat, /Setup-PocketFiles\.ps1/);
  assert.match(startBat, /-Verbose/);
  assert.match(setup, /Have you enabled Developer mode/);
  assert.match(setup, /ExtensionsPage/);
  assert.match(setup, /press ENTER to continue/);
  assert.match(setup, /Read-ConsoleInput/);
  assert.match(setup, /Find-PocketFilesExtensionIds/);
  assert.match(setup, /PocketFiles Extension ID/);
  assert.match(setup, /WRONG ID/);
  assert.doesNotMatch(setup, /Start-Process -FilePath \$browserConfig\.Executable/);
});

test('normal setup downloads a version-matched prebuilt host and verifies SHA-256', () => {
  assert.match(setup, /releases\/download/);
  assert.match(setup, /PocketFiles\.NativeHost-win-x64\.zip/);
  assert.match(setup, /Get-FileHash -LiteralPath \$zipPath -Algorithm SHA256/);
  assert.match(setup, /Get-AuthenticodeSignature -FilePath \$PSCommandPath/);
  assert.match(setup, /Setup-PocketFiles\.ps1 is not signed by a Windows-trusted publisher/);
  assert.match(setup, /ExpectedPublisherThumbprint/);
  assert.match(setup, /signed by a different publisher certificate/);
  assert.match(setup, /Test-TrustedNativeHostSignature/);
  assert.match(setup, /signature\.Status -eq 'Valid'/);
  assert.match(setup, /will not install an unsigned or untrusted Native Host/);
  assert.match(setup, /Setup refused to install the Native Host because it is unsigned/);
  assert.doesNotMatch(setup, /Continue with this checksum-verified but unsigned binary/);
  assert.match(setup, /-PrebuiltHostPath \$prebuiltHost/);
  assert.match(installer, /\[string\]\$PrebuiltHostPath/);
  assert.match(installer, /Installing the verified precompiled PocketFiles Windows Native Host/);
});

test('normal prebuilt installation does not require a local .NET SDK', () => {
  assert.match(installer, /if \(\$PrebuiltHostPath\)/);
  assert.match(installer, /else \{\s*\$dotnet = Get-Command dotnet/);
  assert.match(setup, /No \.NET SDK, \.NET runtime, Node\.js, Git, or NuGet setup is required/i);
});

test('tagged Windows release workflow requires SignPath and publishes only verified signed assets', () => {
  assert.match(releaseWorkflow, /dotnet publish/);
  assert.match(releaseWorkflow, /--self-contained true/);
  assert.match(releaseWorkflow, /PocketFiles\.NativeHost-win-x64\.zip/);
  assert.match(releaseWorkflow, /PocketFiles-.*-Windows\.zip/);
  assert.match(releaseWorkflow, /git archive --format=zip/);
  assert.match(releaseWorkflow, /Get-FileHash/);
  assert.match(releaseWorkflow, /SIGNPATH_API_TOKEN/);
  assert.match(releaseWorkflow, /SIGNPATH_ORGANIZATION_ID/);
  assert.match(releaseWorkflow, /signpath\/github-action-submit-signing-request@v3/);
  assert.match(releaseWorkflow, /Refusing to publish an unsigned Windows release/);
  assert.match(releaseWorkflow, /hostSignature\.Status -ne 'Valid'/);
  assert.match(releaseWorkflow, /setupSignature\.Status -ne 'Valid'/);
  assert.match(releaseWorkflow, /signed by different publisher certificates/);
  assert.doesNotMatch(releaseWorkflow, /POCKETFILES_SIGNING_PFX_BASE64|POCKETFILES_SIGNING_PFX_PASSWORD/);
  assert.match(signPathConfig, /<pe-file path="PocketFiles\.NativeHost\.exe"/);
  assert.match(signPathConfig, /<powershell-file path="Setup-PocketFiles\.ps1"/);
  assert.match(releaseWorkflow, /softprops\/action-gh-release/);
  assert.doesNotMatch(releaseWorkflow, /-Encoding ascii -Encoding ascii/);
  assert.equal(app.version, '1.4.5');
});

test('root keeps one canonical installer and no temporary hotfix files', () => {
  assert.ok(rootEntries.includes('Setup-PocketFiles.ps1'));
  assert.ok(rootEntries.includes('Start.bat'));
  assert.ok(!rootEntries.includes('Setup-PocketFiles-1.4.5-fixed.ps1'));
  assert.ok(!rootEntries.includes('SETUP-1.4.5-FIX.md'));
});

test('user documentation explains the one unavoidable browser confirmation and the MIT terms', () => {
  assert.match(readme, /You do \*\*not\*\* need Git, Node\.js, the \.NET SDK/);
  assert.match(readme, /one-time browser confirmation/);
  assert.match(readme, /MIT License/);
  assert.match(guide, /Developer mode/);
  assert.match(guide, /enter the 32-character Extension ID/i);
  assert.match(guide, /does not open the browser automatically/i);
  assert.match(guide, /You do \*\*not\*\* need Git, Node\.js, the \.NET SDK/);
  assert.match(publicSite, /run <code>Start\.bat<\/code>/i);
  assert.doesNotMatch(publicSite, /Desktop Bridge/);
});
