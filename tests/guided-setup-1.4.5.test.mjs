import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const [startBat, setup, manifestText, packageText, changelog] = await Promise.all([
  read('Start.bat'),
  read('Setup-PocketFiles.ps1'),
  read('manifest.json'),
  read('package.json'),
  read('CHANGELOG.md'),
]);
const manifest = JSON.parse(manifestText);
const packageJson = JSON.parse(packageText);

test('1.4.5 launcher identifies its own version and exact project path', () => {
  assert.match(startBat, /POCKETFILES 1\.4\.5 - GUIDED SETUP/);
  assert.match(startBat, /Running Start\.bat:/);
  assert.match(startBat, /Project folder:/);
  assert.match(setup, /Setup script: \$PSCommandPath/);
  assert.match(setup, /STALE OR MIXED FILES/);
  assert.match(setup, /STALE START\.BAT/);
});

test('guided setup never launches Chrome or Edge automatically', () => {
  assert.match(startBat, /will NOT launch Chrome or Edge/);
  assert.match(setup, /will NOT launch Chrome or Edge/);
  assert.match(setup, /chrome:\/\/extensions\//);
  assert.match(setup, /edge:\/\/extensions\//);
  assert.doesNotMatch(setup, /Start-Process\s+-FilePath\s+\$browserConfig\.Executable/i);
  assert.doesNotMatch(setup, /Start-Process\s+.*ExtensionsPage/i);
});

test('installer asks for Developer Mode, extraction, and unpacked loading in the required order', () => {
  const steps = [
    setup.lastIndexOf('Confirm-DeveloperModeEnabled $browserConfig'),
    setup.lastIndexOf('Confirm-ProjectExtracted'),
    setup.lastIndexOf('Confirm-LoadUnpacked $browserConfig'),
    setup.lastIndexOf('Read-VerifiedExtensionId $browserConfig'),
  ];
  assert.ok(steps.every((value) => value >= 0));
  assert.deepEqual(steps, [...steps].sort((a, b) => a - b));
  assert.match(setup, /STEP 2\/6 - Confirm browser Developer mode/);
  assert.match(setup, /STEP 3\/6 - Confirm PocketFiles is extracted/);
  assert.match(setup, /STEP 4\/6 - Load PocketFiles in the browser/);
  assert.match(setup, /Click Load unpacked/);
  assert.match(setup, /Select this exact folder/);
});

test('interactive prompts use direct console input and Enter advances to ID prompt', () => {
  assert.match(setup, /function Read-ConsoleInput/);
  assert.match(setup, /\[Console\]::ReadLine\(\)/);
  assert.match(setup, /press ENTER to continue/);
  assert.match(setup, /PocketFiles Extension ID:/);
  assert.doesNotMatch(setup, /Read-Host/);
});

test('malformed and mismatched IDs retry; unavailable profile metadata has explicit manual confirmation', () => {
  assert.match(setup, /WRONG ID: expected exactly 32 characters/);
  assert.match(setup, /WRONG ID: this ID does not match PocketFiles loaded from the selected folder/);
  assert.match(setup, /CORRECT ID: it matches PocketFiles loaded from this exact project folder/);
  assert.match(setup, /AUTOMATIC PROFILE CHECK UNAVAILABLE/);
  assert.match(setup, /Is '\$enteredId' exactly the ID shown on your PocketFiles card/);
});

test('extension and package metadata are aligned at 1.4.5', () => {
  assert.equal(manifest.version, '1.4.5');
  assert.equal(packageJson.version, '1.4.5');
  assert.match(changelog, /^## 1\.4\.5/m);
});
