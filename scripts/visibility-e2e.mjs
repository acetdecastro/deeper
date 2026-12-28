import assert from 'node:assert/strict';

// Real documents, lock manager and underlying writes. Hold the incoming
// renderer immediately after the Web Lock grant and delay only its reads.
export async function verifyCommitVisibility(context, origin) {
  const owner = await context.newPage();
  const next = await context.newPage();
  for (const page of [owner, next]) await page.route('**/api/dig', (r) => r.abort());
  await owner.goto(origin);
  await owner.getByRole('button', { name: 'START DIGGING' }).click();
  await owner.locator('.dig:enabled').waitFor();
  const snapshot = await owner.evaluate(() =>
    Object.fromEntries(
      ['deeper:save:v2', 'deeper:commit'].map((k) => [k, localStorage.getItem(k)]),
    ),
  );
  const zero = JSON.parse(snapshot['deeper:save:v2']);
  assert.deepEqual([zero.ore, zero.pendingRawPower], [0, 0]);
  await next.addInitScript((stale) => {
    if (window !== window.top || sessionStorage.getItem('visibility-tested')) return;
    sessionStorage.setItem('visibility-tested', '1');
    const gate = Promise.withResolvers();
    const request = navigator.locks.request.bind(navigator.locks);
    navigator.locks.request = (name, ...args) => {
      if (name !== 'deeper:game') return request(name, ...args);
      const grant = args.pop();
      return request(name, ...args, async (lock) => {
        window.receivedGrant = true;
        await gate.promise;
        return grant(lock);
      });
    };
    const read = Storage.prototype.getItem;
    const write = Storage.prototype.setItem;
    const key = 'deeper:save:v2';
    Storage.prototype.getItem = function (k) {
      if (this === localStorage && Object.hasOwn(stale, k)) {
        window.visibilityTest.reads++;
        return stale[k];
      }
      return read.call(this, k);
    };
    const writes = [];
    Storage.prototype.setItem = function (k, v) {
      write.call(this, k, v);
      if (this === localStorage && k === key) writes.push(JSON.parse(v));
    };
    window.visibilityTest = {
      reads: 0,
      proceed() {
        this.reads = 0;
        gate.resolve();
      },
      propagate() {
        Storage.prototype.getItem = read;
      },
      persisted: () => JSON.parse(read.call(localStorage, key)),
      writes,
    };
  }, snapshot);
  await owner.evaluate(async () => {
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    for (let i = 0; i < 3; i++) useGameStore.getState().dig();
  });
  await owner.waitForFunction(() => document.querySelector('.ore')?.textContent === '3');
  assert.equal(await owner.locator('.ore').textContent(), '3');
  assert.equal(await owner.evaluate(() => JSON.parse(localStorage['deeper:save:v2']).ore), 0);
  await next.goto(origin);
  await next.waitForFunction(() => window.receivedGrant);
  const committed = await owner.evaluate(() => JSON.parse(localStorage['deeper:save:v2']));
  assert.deepEqual([committed.ore, committed.pendingRawPower], [3, 3]);
  await owner.close();
  await next.waitForFunction(async () =>
    (await navigator.locks.query()).held.every((l) => !l.name.startsWith('deeper:commit:')),
  );
  await next.evaluate(() => window.visibilityTest.proceed());
  await next.waitForFunction(() => window.visibilityTest.reads > 0);
  const blocked = await next.evaluate(async () => {
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    const { isSecondaryTab, hydrated } = useGameStore.getState();
    const { persisted, writes } = window.visibilityTest;
    return { isSecondaryTab, hydrated, saved: persisted(), writes };
  });
  assert.deepEqual(blocked, {
    isSecondaryTab: true,
    hydrated: false,
    saved: committed,
    writes: [],
  });
  assert(await next.locator('.dig').isDisabled());
  // No storage event or notification accompanies this change in visibility.
  const first = next.waitForRequest('**/api/dig');
  await next.evaluate(() => window.visibilityTest.propagate());
  await next.locator('.dig:enabled').waitFor();
  // An automatic return sync may follow hydration. Force a lost response
  // and check that the next document resends the very same submission.
  const original = (await first).postDataJSON();
  const result = await next.evaluate(async () => {
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    const state = useGameStore.getState();
    const { persisted, writes } = window.visibilityTest;
    const { ore, pendingRawPower, isSecondaryTab } = state;
    return { ore, pendingRawPower, isSecondaryTab, saved: persisted(), writes };
  });
  assert.deepEqual([result.ore, result.pendingRawPower, result.isSecondaryTab], [3, 3, false]);
  assert.deepEqual(result.writes[0].unresolvedSubmission, committed.unresolvedSubmission);
  const pending = result.saved.unresolvedSubmission;
  assert.equal(pending.amount, 3);
  for (const record of [result.saved, ...result.writes]) {
    if (record.unresolvedSubmission) assert.deepEqual(record.unresolvedSubmission, pending);
    assert.deepEqual([record.ore, record.pendingRawPower], [3, 3]);
    for (const field of ['drillLevel', 'droneLevel', 'capacitorLevel']) {
      assert.deepEqual(record[field], committed[field]);
    }
    assert(record.lastAccountedAt >= committed.lastAccountedAt);
  }
  assert.deepEqual(original, { submissionId: pending.submissionId, rawPower: 3 });
  // Ignore any outgoing pagehide sync.
  let navigated = false;
  next.once('framenavigated', () => {
    navigated = true;
  });
  const retry = next.waitForRequest((req) => navigated && req.url() === origin + '/api/dig');
  await next.reload();
  assert.deepEqual((await retry).postDataJSON(), original);
  await next.locator('.dig:enabled').waitFor();
  const reload = await next.evaluate(async () => {
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    const { ore, pendingRawPower } = useGameStore.getState();
    const save = JSON.parse(localStorage['deeper:save:v2']);
    return [ore, pendingRawPower, save.ore, save.pendingRawPower];
  });
  assert.deepEqual(reload, [3, 3, 3, 3]);
  assert.deepEqual(
    await next.evaluate(() => JSON.parse(localStorage['deeper:save:v2']).unresolvedSubmission),
    pending,
  );
  console.log(
    'Closed owner, delayed reads, zero stale writes and 3 ore / 3 pending through reload passed',
  );
}
