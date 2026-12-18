import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const [license, contributing, readme, guide, setup, installer, startBat, releaseWorkflow, manifest, publicSite] = await Promise.all([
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

test('Start.bat delegates the setup flow and does not require extension-ID copy/paste', () => {
  assert.match(startBat, /Setup-PocketFiles\.ps1/);
  assert.doesNotMatch(startBat, /set \/p "EXTENSION_ID=/i);
  assert.match(setup, /Find-PocketFilesExtensionId/);
  assert.match(setup, /extensions\.settings/);
  assert.match(setup, /Start-Process -FilePath \$browserConfig\.Executable/);
});

test('normal setup downloads a version-matched prebuilt host and verifies SHA-256', () => {
  assert.match(setup, /releases\/download/);
  assert.match(setup, /PocketFiles\.NativeHost-win-x64\.zip/);
  assert.match(setup, /Get-FileHash -LiteralPath \$zipPath -Algorithm SHA256/);
  assert.match(setup, /Continue with this checksum-verified but unsigned binary/);
  assert.match(setup, /invalid or untrusted Authenticode signature/);
  assert.match(setup, /-PrebuiltHostPath \$prebuiltHost/);
  assert.match(installer, /\[string\]\$PrebuiltHostPath/);
  assert.match(installer, /Installing the verified precompiled PocketFiles Windows Native Host/);
});

test('normal prebuilt installation does not require a local .NET SDK', () => {
  assert.match(installer, /if \(\$PrebuiltHostPath\)/);
  assert.match(installer, /else \{\s*\$dotnet = Get-Command dotnet/);
  assert.match(setup, /did not require a local \.NET SDK/i);
});

test('tagged Windows release workflow publishes a self-contained host, checksum, and optional signature', () => {
  assert.match(releaseWorkflow, /dotnet publish/);
  assert.match(releaseWorkflow, /--self-contained true/);
  assert.match(releaseWorkflow, /PocketFiles\.NativeHost-win-x64\.zip/);
  assert.match(releaseWorkflow, /PocketFiles-.*-Windows\.zip/);
  assert.match(releaseWorkflow, /git archive --format=zip/);
  assert.match(releaseWorkflow, /Get-FileHash/);
  assert.match(releaseWorkflow, /POCKETFILES_SIGNING_PFX_BASE64/);
  assert.match(releaseWorkflow, /softprops\/action-gh-release/);
  assert.equal(app.version, '1.3.1');
});

test('user documentation explains the one unavoidable browser confirmation and the MIT terms', () => {
  assert.match(readme, /You do \*\*not\*\* need Git, Node\.js, the \.NET SDK/);
  assert.match(readme, /one-time browser confirmation/);
  assert.match(readme, /MIT License/);
  assert.match(guide, /Developer mode/);
  assert.match(guide, /detects the extension ID from the browser profile automatically/);
  assert.match(guide, /You do \*\*not\*\* need Git, Node\.js, the \.NET SDK/);
  assert.match(publicSite, /run <code>Start\.bat<\/code>/i);
  assert.doesNotMatch(publicSite, /Desktop Bridge/);
});
