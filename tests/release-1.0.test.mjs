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

test('1.4.5 extension metadata is aligned while the unchanged native host remains compatible', () => {
  assert.equal(manifest.version, '1.4.5');
  assert.equal(packageJson.version, '1.4.5');
  assert.match(html, /class="version-pill">1\.4\.5</);
  assert.match(startBat, /PocketFiles 1\.4\.5 - Guided Setup/);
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
    '## What do I need before installing it?',
    'MIT License'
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
    'precompiled host download or checksum verification fails',
    'filename does not appear in Windows search'
  ]) assert.ok(guide.toLowerCase().includes(phrase.toLowerCase()), `Guide is missing: ${phrase}`);
});

test('Native host and security documentation are linked to the current release behavior', () => {
  assert.match(hostReadme, /PocketFiles Windows Native Host/);
  assert.match(hostReadme, /unique release directories/);
  assert.match(security, /Provider isolation in 1\.0\.0/);
});
