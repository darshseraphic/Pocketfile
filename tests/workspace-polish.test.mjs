import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const [html, css, manifestText, packageText, changelog] = await Promise.all([
  read('sidepanel.html'),
  read('sidepanel.css'),
  read('manifest.json'),
  read('package.json'),
  read('CHANGELOG.md'),
]);

const manifest = JSON.parse(manifestText);
const packageJson = JSON.parse(packageText);

test('1.4.5 Settings placeholder uses the tuning/sliders icon, not the previous gear', () => {
  const button = html.match(/<button id="workspace-settings-button"[\s\S]*?<\/button>/)?.[0] ?? '';
  assert.ok(button, 'Settings placeholder button exists');
  assert.match(button, /Settings \(coming soon\)/);
  assert.match(button, /disabled/);
  assert.match(button, /<circle cx="11" cy="6\.5" r="2"\/>/);
  assert.match(button, /<circle cx="8" cy="17\.5" r="2"\/>/);
  assert.match(button, /<circle cx="15" cy="12" r="2"\/>/);
  assert.doesNotMatch(button, /a3\.8a3\.8|19\.4 13\.5/);
});

test('scrollable file, tree, preview, and properties panes use the same slim custom scrollbar', () => {
  for (const selector of ['.file-list', '.folder-tree', '.workspace-preview-content', '.preview-content', '.properties-content']) {
    assert.ok(css.includes(selector), `Missing scrollbar styling for ${selector}`);
  }
  assert.match(css, /::-webkit-scrollbar\s*\{\s*width:\s*6px;\s*height:\s*6px;/);
  assert.match(css, /scrollbar-color:\s*transparent transparent/);
  assert.match(css, /background-color:\s*transparent;[\s\S]*background-clip:\s*padding-box/);
  assert.match(css, /:hover::-webkit-scrollbar-thumb/);
  assert.match(css, /:focus-within::-webkit-scrollbar-thumb/);
  assert.match(css, /--scrollbar-thumb-hover:\s*#747C85/);
});

test('extension and package metadata are aligned at 1.4.5', () => {
  assert.equal(manifest.version, '1.4.5');
  assert.equal(packageJson.version, '1.4.5');
  assert.match(html, /class="version-pill">1\.4\.5</);
});

test('changelog records the settings icon and scrollbar polish', () => {
  const release = changelog.split('## 1.4.2')[0];
  assert.match(release, /## 1\.4\.5/);
  assert.match(release, /three-slider/i);
  assert.match(release, /scrollbar/i);
});
