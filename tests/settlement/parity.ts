// Emit SQL for the disposable harness. The reviewed fixtures stay on their own branch.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { center, cost, dig, population, price, production, Q, U } from './reference.js';

const pin = 'f5fe4b0def127e9ed36edadc94dd9e51a9db6198';
const rows = JSON.parse(
  execFileSync(
    'git',
    ['show', pin + ':tools/economy-simulator/model-export/contract-fixtures.json'],
    { encoding: 'utf8' },
  ),
) as { op: string; args: string[]; expected: string[] }[];
assert.equal(rows.length, 894);
const sql: string[] = [];
let spent = 0n;
const seen = new Map<bigint, bigint>();
const check = (expression: string, expected: bigint[]) =>
  sql.push(
    `IF (${expression}) IS DISTINCT FROM ARRAY[${expected}]::numeric[] THEN RAISE EXCEPTION 'case ${sql.length + 1}'; END IF;`,
  );
for (const row of rows) {
  const [a, b, c, d, e, f] = row.args.map(BigInt);
  const expected = row.expected.map(BigInt);
  let actual: bigint[];
  switch (row.op) {
    case 'cost':
      actual = [cost(Number(a), Number(b), Number(c))];
      break;
    case 'production':
      actual = production(a, b, c, d, e, f);
      break;
    case 'decay':
      actual = [population(a, b, c)];
      check(`ARRAY[economy.population(${a},${b},${c})]`, expected);
      break;
    case 'dig':
      actual = [a === center ? 0n : price(a, c), ...dig(a, b, c)];
      check(
        `SELECT ARRAY[first_price,depth,depth-${a},applied,surplus]::numeric[]
             FROM economy.excavate(${a},${b},${c})`,
        expected,
      );
      break;
    case 'burst': {
      let z = 0n;
      for (let i = 1n; i <= a; i++) z = dig(z, b, i * Q)[0];
      actual = [z];
      sql.push(
        `z:=0; FOR i IN 1..${a} LOOP SELECT depth INTO z FROM economy.excavate(z,${b},i*1e24); END LOOP;`,
      );
      check('ARRAY[z]::numeric[]', expected);
      break;
    }
    case 'initial': {
      const history = [c, d > 0n ? d : -1n]
        .filter((t) => t >= 0n)
        .reduce((x, y) => (x < y ? x : y), b);
      const age = (b - (history < a ? a : history)) / 1000n;
      const n = 4096n + (age <= 30n ? 0n : age >= 7230n ? 7200n : age - 30n);
      actual = [n, e - n, dig(0n, n, Q)[1]];
      // Map the earliest trusted millisecond observation to the creation slot.
      check(
        `SELECT ARRAY[v.n,${e}-v.n,m.depth]::numeric[] FROM
        (SELECT floor(manual+drone)::int n FROM economy.allowance(NULL,to_timestamp(${b}/1000.0),
        ${a},${c < 0n && d <= 0n ? 'null' : 'to_timestamp(' + history + '/1000.0)'},NULL)) v,
        LATERAL economy.excavate(0,v.n,1e24) m`,
        expected,
      );
      break;
    }
    case 'replay': {
      const n = seen.get(a) ?? (b + spent > 4096n ? 4096n - spent : b);
      if (!seen.has(a)) spent += n;
      seen.set(a, n);
      actual = [n, b - n, spent, (spent * U) / 2n];
      check(
        `SELECT ARRAY[applied,deferred,score,depth_ticks]::numeric[]
        FROM test_send('r','r${a}',${b},0)`,
        expected,
      );
      break;
    }
    case 'expiry': {
      const n = b - a < 86400000n ? 2n : 1n;
      const gain = dig(U / 2n, 1n, n * Q)[1];
      actual = [n, n * Q, n, b, gain, gain + U / 2n];
      sql.push(`PERFORM test_fresh(); PERFORM test_send('a','a',1,${a});`);
      check(
        `SELECT ARRAY[members,scale,peak,anchor,gain,depth_ticks]::numeric[]
        FROM test_send('b','b',1,${b})`,
        expected,
      );
      break;
    }
    default:
      throw Error(row.op);
  }
  assert.deepEqual(actual, expected);
}
console.log('DO $$ DECLARE z bigint; BEGIN\n' + sql.join('\n') + '\nEND $$;');
