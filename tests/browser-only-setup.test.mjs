import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const [setup, panel, readme, guide] = await Promise.all([
  read('Setup-PocketFiles.ps1'),
  read('sidepanel.js'),
  read('README.md'),
  read('guide.md'),
]);

test('guided setup completes without downloading or registering the optional Native Host', () => {
  assert.doesNotMatch(setup, /Get-OfficialNativeHost|PocketFiles\.NativeHost-win-x64|Invoke-WebRequest|releases\/download/i);
  assert.doesNotMatch(setup, /NativeInstaller|PrebuiltHostPath|ServicePointManager|Get-FileHash/i);
  assert.match(setup, /STEP 5\/5 - Enter and verify the PocketFiles Extension ID/);
  assert.match(setup, /SETUP COMPLETED/);
  assert.match(setup, /Use browser picker to choose a folder/);
});

test('the missing optional host directs users to the browser folder picker', () => {
  assert.match(panel, /setBrowserPickerFallback\(true\)/);
  assert.match(panel, /optional Windows Native Host is not installed/);
  assert.match(panel, /Use browser picker/);
});

test('user documentation distinguishes browser mode from optional Windows-native features', () => {
  assert.match(readme, /guided setup installs the browser extension only/i);
  assert.match(readme, /Windows Native Host \(optional\)/i);
  assert.match(guide, /standard browser-only setup/i);
  assert.match(guide, /Use browser picker/);
});
