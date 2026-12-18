import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function run(command, args, label) {
  console.log(`\n=== ${label} ===`);
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) {
    throw new Error(`${label} could not start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status ?? 'unknown'}.`);
  }
}

run(process.execPath, ['scripts/test-js.mjs'], 'JavaScript regression tests');

if (process.platform !== 'win32') {
  console.error(
    '\nThe JavaScript-only suite passed. The complete suite additionally requires Windows, ' +
    '.NET 10 SDK, and Windows PowerShell. Run `npm run test:native` on Windows to compile ' +
    'the C# host and exercise the PowerShell installer in an isolated test registry.'
  );
  process.exit(1);
}

run(
  'powershell.exe',
  ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tests/native/Run-NativeTests.ps1'],
  'Windows native build and installer tests',
);

console.log('\nAll PocketFiles test layers passed.');
