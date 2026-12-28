import assert from 'node:assert/strict';

// Isolated 595601c ownership fixture. Use the application's store, with the
// old hydrate-before-claim startup and save-on-loss handlers, no Web Lock,
// no acknowledgment and no autosave to hide an unsaved balance.
async function legacyPage(context, origin) {
  const old = await context.newPage();
  await old.route('**/old-client', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<title>Legacy fixture</title>' }),
  );
  await old.goto(origin + '/old-client');
  await old.evaluate(async () => {
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    const state = useGameStore.getState;
    const id = crypto.randomUUID();
    const key = 'deeper:active_tab';
    const channel = new BroadcastChannel('deeper:tab_lock');
    function lost() {
      state().saveGame();
      state().setSecondaryTab(true);
    }
    channel.onmessage = ({ data }) => {
      if (data.type === 'claim' && data.tabId !== id) lost();
    };
    window.addEventListener('storage', (e) => {
      if (e.key === key && e.newValue && e.newValue !== id) lost();
    });
    function claim() {
      localStorage.setItem(key, id);
      channel.postMessage({ type: 'claim', tabId: id });
    }
    state().hydrateGame();
    claim();
    window.legacy = {
      state,
      reclaim() {
        claim();
        state().setSecondaryTab(false);
        state().hydrateGame();
      },
    };
  });
  return old;
}

export async function verifyRollout(context, origin) {
  const old = await legacyPage(context, origin);
  await old.evaluate(() => {
    for (let i = 0; i < 3; i++) window.legacy.state().dig();
  });
  const saved = (page) => page.evaluate(() => JSON.parse(localStorage['deeper:save:v2']));
  assert.equal((await saved(old)).ore, 0);
  const current = await context.newPage();
  await current.setViewportSize({ width: 320, height: 568 });
  // Stall the first offline-return request. Never send it to the backend.
  const unblock = Promise.withResolvers();
  await current.route('**/api/dig', async (route) => {
    await unblock.promise;
    await route.abort();
  });
  await current.goto(origin);
  const modal = current.locator('.tab-notice:modal');
  await modal.getByText('Save updated').waitFor();
  assert(await old.evaluate(() => window.legacy.state().isSecondaryTab));
  assert(await current.locator('.dig').isDisabled());
  assert(await modal.evaluate((d) => d.scrollHeight <= d.clientHeight));
  const { ore, pendingRawPower, unresolvedSubmission } = await saved(current);
  assert.deepEqual([ore, pendingRawPower, unresolvedSubmission], [3, 3, null]);
  await current.screenshot({ path: 'test-results/rollout/migration.png' });
  await old.close();
  const [sent] = await Promise.all([
    current.waitForRequest('**/api/dig'),
    modal.getByText('Load saved progress').click(),
  ]);
  const request = sent.postDataJSON();
  assert.equal(request.rawPower, 3);
  await current.locator('.dig:enabled').click();
  assert.equal(await current.locator('.ore').textContent(), '4');
  const next = await context.newPage();
  await next.route('**/api/dig', (r) => r.abort());
  await next.goto(origin);
  await modal.getByText('Finishing transfer').waitFor();
  const start = performance.now();
  await next.locator('.dig:enabled').waitFor({ timeout: 15000 });
  const elapsed = performance.now() - start;
  unblock.resolve();
  const balance = await saved(next);
  assert.deepEqual(
    [balance.ore, balance.pendingRawPower, balance.unresolvedSubmission.submissionId],
    [4, 4, request.submissionId],
  );
  assert(await current.locator('.dig').isDisabled());
  console.log(
    'Mixed-version 3+1, stalled sync and preserved submission passed. Observed wait',
    Math.round(elapsed),
    'ms',
  );

  // A returning old client writes during hydration and takes over without
  // asking. The live updated balance must survive those writes and claims.
  await next.locator('.dig').click();
  const returning = await legacyPage(context, origin);
  const conflict = next.locator('.tab-notice:modal');
  await conflict.getByText('Older tab detected').waitFor();
  await returning.waitForFunction(() => window.legacy.state().isSecondaryTab);
  await returning.evaluate(() => window.legacy.reclaim());
  await returning.waitForFunction(() => window.legacy.state().isSecondaryTab);
  assert(await next.locator('.dig').isDisabled());
  await next.screenshot({ path: 'test-results/rollout/conflict.png' });
  await returning.close();
  await conflict.getByText('Keep this progress').click();
  await next.locator('.dig:enabled').waitFor();
  const recovered = await saved(next);
  assert.deepEqual(
    [recovered.ore, recovered.pendingRawPower, recovered.unresolvedSubmission.submissionId],
    [5, 5, request.submissionId],
  );
  console.log('Legacy startup and repeated reclaim during unsaved updated play passed');
}
