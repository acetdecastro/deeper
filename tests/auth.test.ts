import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it.each([
  ['environment takes precedence', { FIREBASE_PROJECT_ID: 'fixture-env' }, 'fixture-env'],
  ['file fallback', {}, 'fixture-file'],
] as const)('production Firebase project ID uses %s', (_, env, expected) => {
  mkdirSync('.local', { recursive: true });
  const dir = mkdtempSync('.local/auth-');
  try {
    writeFileSync(join(dir, 'firebase-applet-config.json'), '{"projectId":"fixture-file"}');
    // Run startup resolution in a clean process without inherited Cloud settings.
    const id = execFileSync(process.execPath, [
      '--import', 'tsx', '--input-type=module', '-e',
      `process.chdir(process.argv[1]);
       const { PROJECT_ID } = await import('./server/auth.ts');
       process.stdout.write(PROJECT_ID);`, dir,
    ], { encoding: 'utf8', env: { PATH: process.env.PATH, NODE_ENV: 'production', ...env } });
    expect(id).toBe(expected);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
