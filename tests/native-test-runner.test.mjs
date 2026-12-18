import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const runner = await readFile(new URL('../scripts/test-all.mjs', import.meta.url), 'utf8');
const nativeTests = await readFile(new URL('../tests/native/Run-NativeTests.ps1', import.meta.url), 'utf8');
const workflow = await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');

test('npm test runs the orchestrated complete test suite', () => {
  assert.equal(packageJson.scripts.test, 'node scripts/test-all.mjs');
  assert.equal(packageJson.scripts['test:js'], 'node scripts/test-js.mjs');
  assert.match(packageJson.scripts['test:native'], /tests\/native\/Run-NativeTests\.ps1/);
});

test('complete test runner executes JavaScript tests and requires Windows for native tests', () => {
  assert.match(runner, /JavaScript regression tests/);
  assert.match(runner, /process\.platform !== 'win32'/);
  assert.match(runner, /Windows PowerShell/);
  assert.match(runner, /Run-NativeTests\.ps1/);
});

test('native test harness compiles and publishes the C# host by invoking the real installer', () => {
  assert.match(nativeTests, /Install-NativeHost\.ps1/);
  assert.match(nativeTests, /-TestMode/);
  assert.match(nativeTests, /dotnet --list-sdks/);
  assert.match(nativeTests, /Test-Path -LiteralPath \$manifest\.path/);
});

test('native test harness verifies isolated Windows registry registration and invalid input', () => {
  assert.match(nativeTests, /PocketFiles\\InstallerTests/);
  assert.match(nativeTests, /invalid extension ID/);
  assert.match(nativeTests, /unsupported browsers/);
  assert.match(nativeTests, /real Chrome registration unchanged/);
});

test('GitHub Actions runs JavaScript checks and complete Windows native checks', () => {
  assert.match(workflow, /runs-on: ubuntu-latest/);
  assert.match(workflow, /runs-on: windows-latest/);
  assert.match(workflow, /dotnet-version: 10\.0\.x/);
  assert.match(workflow, /run: npm test/);
  assert.match(workflow, /run: npm run test:js/);
});

test('README distinguishes JavaScript contracts from real native build and installer tests', () => {
  assert.match(readme, /JavaScript-only/);
  assert.match(readme, /PowerShell installer/);
  assert.match(readme, /C# host/);
  assert.match(readme, /npm run test:native/);
});
