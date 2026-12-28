import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const local = {
  FIREBASE_PROJECT_ID: 'demo-deeper',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  USE_LOCAL_DATABASE: 'true',
  POSTGREST_URL: 'http://127.0.0.1:3001',
};
for (const boundary of [{ NODE_ENV: 'production' }, { K_SERVICE: 'test' }]) {
  for (const setting of [
    local, { USE_LOCAL_DATABASE: 'true' },
    { FIREBASE_AUTH_EMULATOR_HOST: local.FIREBASE_AUTH_EMULATOR_HOST },
    { VITE_USE_FIREBASE_EMULATOR: 'true' },
  ]) reject({ ...boundary, ...setting });
}
reject({ ...local, POSTGREST_URL: 'http://127.0.0.1:3001@example.invalid' });
reject({ ...local, USE_LOCAL_DATABASE: 'false' });
reject({ ...local, FIREBASE_PROJECT_ID: 'wrong' });

function reject(env) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { PATH: process.env.PATH, PORT: '18787', ...env }, encoding: 'utf8', timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unsafe local database/);
}
console.log('Passed 11 startup rejection cases');
