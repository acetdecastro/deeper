import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { vectors } from './vectors';
import { external } from './external';
const fixtures = vectors();
const file = new URL('contract-fixtures.json', import.meta.url);
if (process.argv[2])
  writeFileSync(external(process.argv[2]), JSON.stringify(fixtures, null, 1) + '\n', {
    flag: 'wx',
  });
else assert.deepEqual(fixtures, JSON.parse(readFileSync(file, 'utf8')));
const array = (a: string[]) => 'ARRAY[' + a.join(',') + ']::numeric[]';
const sql = readFileSync(new URL('parity.sql', import.meta.url), 'utf8').replace(
  '/*ROWS*/',
  fixtures
    .map((x, i) => '(' + i + ",'" + x.op + "'," + array(x.args) + ',' + array(x.expected) + ')')
    .join(',\n'),
);
const docker = (args: string[], input = '') =>
  execFileSync('docker', ['--host=unix:///var/run/docker.sock', ...args], {
    input,
    encoding: 'utf8',
  }).trim();
const id = docker([
  'run',
  '--pull=never',
  '--network',
  'none',
  '--rm',
  '-d',
  '-e',
  'POSTGRES_PASSWORD=' + randomUUID(),
  'postgres:16-alpine',
]);
try {
  docker(['exec', id, 'sh', '-c', 'until pg_isready -h 127.0.0.1 -U postgres; do sleep .5; done']);
  docker(['exec', '-i', id, 'psql', '-Xq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'], sql);
  console.log(fixtures.length, 'TypeScript and PostgreSQL contract comparisons passed');
} finally {
  docker(['rm', '-f', id]);
}
