import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const installer = await readFile(new URL('../native-host/windows/Install-NativeHost.ps1', import.meta.url), 'utf8');
const startBat = await readFile(new URL('../Start.bat', import.meta.url), 'utf8');
const setupScript = await readFile(new URL('../Setup-PocketFiles.ps1', import.meta.url), 'utf8');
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

test('Start.bat delegates one-command setup without asking users to copy the extension ID', () => {
  assert.doesNotMatch(startBat, /EXTENSION_ID=/i);
  assert.match(startBat, /Setup-PocketFiles\.ps1/);
  assert.match(startBat, /ExecutionPolicy Bypass/);
});

test('extension and package metadata are aligned at 1.3.1', () => {
  assert.equal(manifest.version, '1.3.1');
  assert.equal(packageJson.version, '1.3.1');
});


test('Start.bat offers browser selection and calls the automated setup script', () => {
  assert.match(startBat, /Select your browser:/);
  assert.match(startBat, /Google Chrome/);
  assert.match(startBat, /Microsoft Edge/);
  assert.match(startBat, /Setup-PocketFiles\.ps1/);
  assert.match(startBat, /manifest\.json was not found/);
});

test('PowerShell installer validates project input and rolls back the old manifest on registration failure', () => {
  assert.match(installer, /Native host project file was not found/);
  assert.match(installer, /\$BackupManifestPath/);
  assert.match(installer, /Native Messaging registry verification failed/);
  assert.match(installer, /Native Messaging manifest verification failed/);
  assert.match(installer, /Copy-Item -LiteralPath \$BackupManifestPath -Destination \$ManifestPath -Force/);
  assert.match(installer, /Get-Content -LiteralPath \$registeredManifest -Raw \| ConvertFrom-Json/);
  assert.match(installer, /previousRegistryManifest/);
  assert.match(installer, /registryBase\.CreateSubKey/);
  assert.match(installer, /Could not fully restore the previous Native Messaging registry mapping/);
});


test('native installer accepts a prebuilt executable without requiring the SDK', () => {
  assert.match(installer, /\[string\]\$PrebuiltHostPath/);
  assert.match(installer, /\[switch\]\$BuildFromSource/);
  assert.match(installer, /Installing the verified precompiled/);
  assert.match(installer, /Choose either -PrebuiltHostPath or -BuildFromSource/);
});


test('setup auto-detects the loaded extension ID from the browser profile', () => {
  assert.match(setupScript, /Find-PocketFilesExtensionId/);
  assert.match(setupScript, /extensions\.settings/);
  assert.match(setupScript, /Press Enter after PocketFiles appears/);
  assert.match(setupScript, /Enter the PocketFiles extension ID shown on the browser extensions page/);
});

test('setup fetches the matching prebuilt release and verifies its checksum', () => {
  assert.match(setupScript, /PocketFiles\.NativeHost-win-x64\.zip/);
  assert.match(setupScript, /Get-FileHash -LiteralPath \$zipPath -Algorithm SHA256/);
  assert.match(setupScript, /releases\/download/);
});
