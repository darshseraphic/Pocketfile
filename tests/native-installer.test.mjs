import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const installer = await readFile(new URL('../native-host/windows/Install-NativeHost.ps1', import.meta.url), 'utf8');
const startBat = await readFile(new URL('../Start.bat', import.meta.url), 'utf8');
const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

test('native installer publishes to a unique side-by-side release directory', () => {
  assert.match(installer, /Join-Path \$PublishRoot 'releases'/);
  assert.match(installer, /\[guid\]::NewGuid\(\)/);
  assert.match(installer, /-o \$ReleasePath/);
  assert.match(installer, /immutable, unique release directory/);
  assert.doesNotMatch(installer, /\$HostExecutable = Join-Path \$PublishPath 'PocketFiles\.NativeHost\.exe'/);
});

test('native installer only updates the registered manifest after a successful publish', () => {
  const publishCheck = installer.indexOf("if ($publishExitCode -ne 0");
  const manifestWrite = installer.indexOf('[System.IO.File]::WriteAllText($ManifestTempPath');
  assert.ok(publishCheck >= 0 && manifestWrite > publishCheck);
  assert.match(installer, /Move-Item -LiteralPath \$ManifestTempPath -Destination \$ManifestPath -Force/);
  assert.match(installer, /The existing registered host was left unchanged/);
});

test('installer protects active releases during old-version cleanup', () => {
  assert.match(installer, /Get-Process -Name 'PocketFiles\.NativeHost'/);
  assert.match(installer, /activeExecutablePaths/);
  assert.match(installer, /if \(\$isRunning\) \{/);
  assert.match(installer, /Skipped old-release cleanup because a running native host could not be inspected/);
});

test('Start.bat continues to collect the extension ID and invoke the native installer', () => {
  assert.match(startBat, /set \/p "EXTENSION_ID=/i);
  assert.match(startBat, /Install-NativeHost\.ps1/);
  assert.match(startBat, /ExecutionPolicy Bypass/);
});

test('extension and package metadata are aligned at 0.8.5', () => {
  assert.equal(manifest.version, '0.8.5');
  assert.equal(packageJson.version, '0.8.5');
});
