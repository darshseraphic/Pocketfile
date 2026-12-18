import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const [manifestText, packageText, html, startBat, hostOperations, readme, guide, hostReadme, security] = await Promise.all([
  read('manifest.json'),
  read('package.json'),
  read('sidepanel.html'),
  read('Start.bat'),
  read('native-host/windows/NativeOperations.cs'),
  read('README.md'),
  read('guide.md'),
  read('native-host/windows/README.md'),
  read('security.md')
]);

const manifest = JSON.parse(manifestText);
const packageJson = JSON.parse(packageText);

test('1.2.0 extension metadata is aligned while the unchanged native host remains compatible', () => {
  assert.equal(manifest.version, '1.2.0');
  assert.equal(packageJson.version, '1.2.0');
  assert.match(html, /class="version-pill">1\.2\.0</);
  assert.match(startBat, /POCKETFILES 1\.2\.0 - WINDOWS SETUP/);
  assert.match(hostOperations, /hostVersion = "1\.0\.0"/);
  assert.match(hostOperations, /protocolVersion = ProtocolVersion/);
  assert.match(hostOperations, /ProtocolVersion = 2/);
});

test('README explains the product purpose, design rationale, provider split, and installation', () => {
  for (const phrase of [
    '## What is PocketFiles?',
    '## Why we built it',
    'Windows native mode',
    'Browser folder mode',
    '## Install PocketFiles',
    'Load unpacked',
    'Start.bat',
    '## How local data is handled',
    'Pocketfile Proprietary Source-Available License'
  ]) assert.ok(readme.includes(phrase), `README is missing: ${phrase}`);
});

test('User guide documents the major functions and practical troubleshooting', () => {
  for (const phrase of [
    'Connect and switch folders',
    'Browse folders',
    'Search',
    'Names + content',
    'Select and organize items',
    'Run in Windows',
    'Move to Recycle Bin',
    'Copy and paste',
    'Create and extract ZIP archives',
    'Add files by drag and drop',
    'Keyboard shortcuts and appearance',
    'Troubleshooting',
    'folder picker does not appear',
    'build fails because .NET is missing',
    'filename does not appear in Windows search'
  ]) assert.ok(guide.toLowerCase().includes(phrase.toLowerCase()), `Guide is missing: ${phrase}`);
});

test('Native host and security documentation are linked to the 1.0 release behavior', () => {
  assert.match(hostReadme, /PocketFiles Windows Native Host \(v1\.0\.0\)/);
  assert.match(hostReadme, /publishes every build into/);
  assert.match(security, /Provider isolation in 1\.0\.0/);
});
