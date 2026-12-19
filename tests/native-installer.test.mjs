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

test('Start.bat delegates the guided verbose setup and passes the selected browser', () => {
  assert.match(startBat, /Setup-PocketFiles\.ps1/);
  assert.match(startBat, /ExecutionPolicy Bypass/);
  assert.match(startBat, /-Verbose/);
  assert.match(startBat, /The browser will NOT be opened automatically/i);
});

test('extension and package metadata are aligned at 1.4.5', () => {
  assert.equal(manifest.version, '1.4.5');
  assert.equal(packageJson.version, '1.4.5');
});


test('Start.bat offers browser selection and calls the automated setup script', () => {
  assert.match(startBat, /Select the browser where you want to load PocketFiles:/);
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


test('setup asks for Developer mode and Load unpacked confirmation without launching the browser', () => {
  assert.match(setupScript, /Have you enabled Developer mode/);
  assert.match(setupScript, /Have you extracted\/unpacked the complete PocketFiles ZIP/);
  assert.match(setupScript, /Click Load unpacked/);
  assert.match(setupScript, /Select this exact folder/);
  assert.match(setupScript, /will NOT open a browser window automatically/i);
  assert.doesNotMatch(setupScript, /Start-Process -FilePath \$browserConfig\.Executable/);
});

test('setup manually accepts and verifies the entered extension ID against the exact loaded folder', () => {
  assert.match(setupScript, /Find-PocketFilesExtensionIds/);
  assert.match(setupScript, /extensions\.settings/);
  assert.match(setupScript, /@\('Preferences', 'Secure Preferences'\)/);
  assert.match(setupScript, /modifying either file/);
  assert.match(setupScript, /PocketFiles Extension ID/);
  assert.match(setupScript, /CORRECT ID/);
  assert.match(setupScript, /WRONG ID/);
  assert.match(setupScript, /does not match PocketFiles loaded from the selected folder/);
  assert.match(setupScript, /AUTOMATIC PROFILE CHECK UNAVAILABLE/);
  assert.match(setupScript, /manually confirmed ID/);
});

test('setup performs verbose prerequisite checks and does not require the .NET SDK for users', () => {
  assert.match(startBat, /-Verbose/);
  assert.match(setupScript, /Test-SetupDependencies/);
  assert.match(setupScript, /TLS 1\.2/);
  assert.match(setupScript, /No \.NET SDK, \.NET runtime, Node\.js, Git, or NuGet setup is required/);
  assert.match(setupScript, /winget install/);
});

test('setup fetches the matching prebuilt release and verifies its checksum', () => {
  assert.match(setupScript, /PocketFiles\.NativeHost-win-x64\.zip/);
  assert.match(setupScript, /Get-FileHash -LiteralPath \$zipPath -Algorithm SHA256/);
  assert.match(setupScript, /releases\/download/);
});
