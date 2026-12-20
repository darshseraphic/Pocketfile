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

test('workspace header does not render the unused settings placeholder', () => {
  assert.doesNotMatch(html, /workspace-settings-button|Settings \(coming soon\)/);
  assert.doesNotMatch(css, /workspace-settings-button/);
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

test('changelog records removal of the unused settings placeholder and scrollbar polish', () => {
  const release = changelog.split('## 1.4.2')[0];
  assert.match(release, /## 1\.4\.5/);
  assert.match(release, /settings placeholder/i);
  assert.match(release, /scrollbar/i);
});

test('full-screen workspace folder icons use iOS Files blue without changing panel styling', () => {
  assert.match(css, /:root\[data-display-mode="workspace"\] \.workspace-mono-icon\.workspace-list-folder-icon,[\s\S]*?:root\[data-display-mode="workspace"\] \.workspace-mono-icon\.grid-folder-icon\s*\{\s*color:\s*#0A84FF;/);
  assert.match(css, /\.file-icon\.folder\s*\{\s*color:\s*var\(--ink\);\s*\}/);
});
