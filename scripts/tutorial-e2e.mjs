import assert from 'node:assert/strict';

const key = 'deeper:ui:tutorial:v1';
const milestone = (p) => p.evaluate((key) => localStorage.getItem(key), key);
const set = (p, values) =>
  p.evaluate(async (patch) => {
    (await import('/src/stores/gameStore.ts')).useGameStore.setState(patch);
  }, values);
const balances = (p) =>
  p.evaluate(async () => {
    const { ore, pendingRawPower, drillLevel, droneLevel, capacitorLevel, totalContributedMeters } =
      (await import('/src/stores/gameStore.ts')).useGameStore.getState();
    return [ore, pendingRawPower, drillLevel, droneLevel, capacitorLevel, totalContributedMeters];
  });
const dig = (p) => p.locator('.dig:enabled');
const tab = (p, id) => p.locator('nav [data-tab="' + id + '"]').click();
const hint = (p, n) => p.locator('.tutorial[data-step="' + n + '"]').waitFor();
const absent = async (p) => {
  await p
    .locator('.tutorial, [data-tutorial-target], [data-guide]')
    .first()
    .waitFor({ state: 'detached' });
};
const act = (p, name) => p.locator('.tutorial').getByRole('button', { name, exact: true });
const ready = async (p) => {
  await dig(p).waitFor();
  await p.waitForFunction(
    async () => (await import('/src/stores/gameStore.ts')).useGameStore.getState().profileLoaded,
  );
};
async function start(p, origin) {
  await p.goto(origin);
  await p.locator('.launch-start').click();
  await absent(p);
  await ready(p);
}
async function reload(p) {
  await p.reload();
  await ready(p);
}

async function hold(p, origin) {
  const posts = [];
  p.on('request', (r) => {
    if (r.method() === 'POST' && r.url().startsWith(origin + '/api/')) posts.push(r.url());
  });
  await p.clock.install();
  await start(p, origin);
  await hint(p, 1);
  assert(await dig(p).evaluate((el) => document.activeElement === el));
  const price = await p.evaluate(async () => {
    const { UPGRADE_ORDER } = await import('/src/game/config.ts');
    const { getUpgradeCost } = await import('/src/game/economy/upgrades.ts');
    return Math.min(...UPGRADE_ORDER.map((id) => getUpgradeCost(id, 0)));
  });
  await p.clock.pauseAt(new Date((await p.evaluate(() => Date.now())) + 1000));
  // Advance the real hold controller by exact repeat intervals. A remounted
  // controller would lose capture, add a dig or miss the second interval.
  const b = await dig(p).boundingBox();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await p.mouse.down();
  await absent(p);
  assert.equal(await milestone(p), 'workshop');
  assert.deepEqual(await balances(p), [1, 1, 0, 0, 0, 0]);
  const interval = await p.evaluate(async () =>
    Math.ceil(1000 / (await import('/src/game/config.ts')).MANUAL_DIGS_PER_SECOND),
  );
  await p.clock.runFor((price - 2) * interval);
  assert.deepEqual(await balances(p), [price - 1, price - 1, 0, 0, 0, 0]);
  await p.clock.runFor(interval);
  assert.deepEqual(await balances(p), [price, price, 0, 0, 0, 0]);
  await p.clock.runFor(6 * interval);
  assert(await p.locator('.dig.holding').isVisible());
  await absent(p);
  await p.mouse.up();
  await p.clock.runFor(950);
  await hint(p, 2);
  const held = [price + 6, price + 6, 0, 0, 0, 0];
  assert.deepEqual(await balances(p), held);
  await p.clock.resume();
  await act(p, 'Got it').click();
  await hint(p, 3);
  await act(p, "Let's dig!").press('Space');
  await absent(p);
  assert.deepEqual(await balances(p), held);
  assert.equal(await milestone(p), 'completed');
  assert.deepEqual(posts, []);
  await reload(p);
  await p.waitForTimeout(1000);
  await absent(p);
  assert.equal(await milestone(p), 'completed');
  await replay(p, 'completed');
}

async function replay(p, choice) {
  const before = await balances(p);
  await tab(p, 'world');
  await p.locator('.how-to-play').click();
  for (const id of [1, 2, 3]) {
    await hint(p, id);
    assert.equal(await milestone(p), choice);
    const action = act(p, id === 3 ? "Let's dig!" : 'Next');
    if (id > 1) assert(await action.evaluate((el) => document.activeElement === el));
    await action.press(id === 2 ? 'Enter' : 'Space');
  }
  await absent(p);
  assert.equal(await milestone(p), choice);
  assert.deepEqual(await balances(p), before);
  assert(await p.locator('[data-tab="world"][aria-current]').isVisible());
}

async function continuation(p, origin) {
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await start(p, origin);
  await hint(p, 1);
  assert.equal(
    await p.locator('.tutorial').evaluate((el) => el.getAnimations({ subtree: true }).length),
    0,
  );
  await reload(p);
  await hint(p, 1);
  // Deliberately exhaust the real limiter in the same task as an assistive
  // activation, bypassing the UI only for the preceding accepted fixture digs.
  await p.evaluate(async () => {
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    const { MANUAL_DIG_BURST } = await import('/src/game/config.ts');
    for (let i = 0; i < MANUAL_DIG_BURST; i++) useGameStore.getState().dig();
    const before = useGameStore.getState().ore;
    document.querySelector('.dig').click();
    if (useGameStore.getState().ore !== before) throw Error('Expected a rejected dig');
    useGameStore.setState({ droneLevel: 1 });
    useGameStore.getState().tick(1);
    if (useGameStore.getState().ore <= before) throw Error('Expected passive ore');
    useGameStore.setState({ droneLevel: 0, ore: 0, pendingRawPower: 0 });
  });
  await p.waitForTimeout(900);
  await hint(p, 1);
  assert.equal(await milestone(p), 'dig');
  await dig(p).tap();
  assert.equal(await milestone(p), 'workshop');
  assert.deepEqual(await balances(p), [1, 1, 0, 0, 0, 0]);
  await p.waitForTimeout(900);
  await absent(p);
  await set(p, { ore: 100 });
  await hint(p, 2);
  await reload(p);
  await hint(p, 2);
  await tab(p, 'workshop');
  await absent(p);
  assert.equal(await milestone(p), 'world');
  await p.locator('.price:enabled').first().click();
  assert.equal((await balances(p))[2], 1);
  await tab(p, 'dig');
  await hint(p, 3);
  await reload(p);
  await hint(p, 3);
  await act(p, 'Skip').click();
  await absent(p);
  assert.equal(await milestone(p), 'skipped');
  await p.evaluate((key) => localStorage.removeItem(key), key);
  await reload(p);
  await p.waitForTimeout(1100);
  await absent(p);
  assert.equal(await milestone(p), null);
  assert.equal((await balances(p))[2], 1);
}

async function desktop(p, origin) {
  await p.setViewportSize({ width: 1440, height: 900 });
  await start(p, origin);
  await dig(p).press('Enter');
  assert.equal(await milestone(p), 'workshop');
  await set(p, { ore: 100 });
  await p.locator('.workshop .panel-toggle').click();
  await hint(p, 2);
  assert.equal(await p.locator('.workshop .panel-toggle').getAttribute('aria-expanded'), 'false');
  await p.getByRole('button', { name: 'Cinematic mode' }).click();
  await absent(p);
  assert.equal(await milestone(p), 'workshop');
  await p.keyboard.press('Escape');
  await hint(p, 2);
  await p.locator('.workshop .panel-toggle').click();
  await hint(p, 3);
  assert.equal(await milestone(p), 'world');
  assert(await p.locator('.world').isVisible());
  assert.deepEqual(await balances(p), [100, 1, 0, 0, 0, 0]);
  await act(p, "Let's dig!").press('Enter');
  await absent(p);
  assert.equal(await milestone(p), 'completed');
}

async function early(p, origin) {
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.addInitScript(() => {
    window.steps = [];
    new MutationObserver(() => {
      const step = document.querySelector('.tutorial')?.dataset.step;
      if (step) window.steps.push(step);
    }).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-step'],
    });
  });
  await p.goto(origin);
  await p.locator('.launch-start').click();
  await dig(p).waitFor();
  await dig(p).press('Space');
  await set(p, { ore: 100 });
  await p.locator('.price:enabled').first().click();
  await hint(p, 3);
  assert.deepEqual(await p.evaluate(() => [...new Set(window.steps)]), ['3']);
  assert.equal((await balances(p))[2], 1);
  await p.evaluate((key) => localStorage.setItem(key, 'workshop'), key);
  await reload(p);
  await hint(p, 3);
  assert.equal(await milestone(p), 'world');
}

async function skipAndReplay(p, origin) {
  await p.addInitScript((key) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, 'invalid');
  }, key);
  await start(p, origin);
  await hint(p, 1);
  await act(p, 'Skip').press('Space');
  await absent(p);
  assert.deepEqual(await balances(p), [0, 0, 0, 0, 0, 0]);
  await reload(p);
  await p.waitForTimeout(1000);
  await absent(p);
  assert.equal(await milestone(p), 'skipped');
  await p.context().setOffline(true);
  await replay(p, 'skipped');
  await p.evaluate(async () => {
    const { UPGRADES } = await import('/src/game/config.ts');
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    useGameStore.setState({
      drillLevel: UPGRADES.drill.maxLevel,
      droneLevel: UPGRADES.drone.maxLevel,
      capacitorLevel: UPGRADES.capacitor.maxLevel,
      totalContributedMeters: 1000,
      ore: 0,
    });
  });
  // Passive production is still running at maximum level during replay.
  await p.locator('.how-to-play').click();
  await hint(p, 1);
  for (const [width, height] of [
    [1440, 900],
    [320, 568],
    [640, 320],
  ]) {
    await p.setViewportSize({ width, height });
    await p
      .locator(width === 1440 ? '.tutorial[data-place="desk"]' : '.browsing .tutorial')
      .waitFor();
    assert(
      await p.locator('.tutorial').evaluate((el) => {
        const b = el.getBoundingClientRect();
        return (
          b.left >= 0 &&
          b.right <= innerWidth &&
          b.bottom <= innerHeight &&
          [...el.querySelectorAll('button')].every((control) => {
            const r = control.getBoundingClientRect();
            return control.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            );
          })
        );
      }),
    );
  }
  await act(p, 'Next').click();
  await act(p, 'Next').click();
  await act(p, "Let's dig!").click();
  await absent(p);
  assert.equal(await milestone(p), 'skipped');
  assert.equal((await balances(p))[5], 1000);
}

async function priority(p, origin) {
  await start(p, origin);
  await hint(p, 1);
  const visibility = (hidden) =>
    p.evaluate((value) => {
      if (value) Object.defineProperty(document, 'hidden', { configurable: true, value });
      else delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await visibility(true);
  await absent(p);
  await visibility(false);
  await hint(p, 1);
  assert.equal(await milestone(p), 'dig');
  await set(p, {
    offlineSummary: {
      timeAwaySeconds: 80,
      effectiveDurationSeconds: 80,
      oreEarned: 80,
      estimatedMeters: 80,
      capReached: false,
      maxOfflineHours: 2,
    },
  });
  await p.locator('dialog:modal #welcome').waitFor();
  await absent(p);
  await p.getByRole('button', { name: 'Dismiss' }).click();
  await hint(p, 1);
  await set(p, { saveError: 'Save failed' });
  await p.getByRole('button', { name: 'Save issue' }).click();
  await absent(p);
  await p.keyboard.press('Escape');
  await set(p, { saveError: null });
  await hint(p, 1);
  await dig(p).tap();
  await set(p, { ore: 100 });
  await hint(p, 2);
  await p.route('**/api/dig', (route) =>
    route.fulfill({ status: 503, json: { error: 'Unavailable' } }),
  );
  await p.locator('.sync button').click();
  await p
    .getByText(/Retrying in/)
    .first()
    .waitFor();
  await p.evaluate(() => window.scrollTo(0, 0));
  await hint(p, 2);
  const receipt = () =>
    p.evaluate(
      async () =>
        (await import('/src/stores/gameStore.ts')).useGameStore.getState().unresolvedSubmission
          ?.submissionId,
    );
  const pending = await receipt();
  assert(pending);
  await act(p, 'Skip').click();
  await absent(p);
  assert.equal(await milestone(p), 'skipped');
  assert.equal(await receipt(), pending);
}

async function handoff(p, origin) {
  await start(p, origin);
  await hint(p, 1);
  const other = await p.context().newPage();
  await other.goto(origin);
  const claim = (page) => page.getByText('Take Over Here');
  await claim(p).waitFor();
  await absent(p);
  await hint(other, 1);
  await p.keyboard.press('Space');
  assert.equal(await milestone(other), 'dig');
  await dig(other).tap();
  await set(other, { ore: 100 });
  await claim(p).click();
  await claim(other).waitFor();
  await hint(p, 2);
  await absent(other);
  assert.deepEqual(await balances(p), [100, 1, 0, 0, 0, 0]);
  await act(p, 'Skip').click();
  await claim(other).click();
  await claim(p).waitFor();
  await ready(other);
  await other.waitForTimeout(1100);
  await absent(other);
  assert.equal(await milestone(other), 'skipped');
}

async function unavailable(p, origin) {
  await p.addInitScript((key) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === key) throw new DOMException('Full', 'QuotaExceededError');
      write.call(this, k, v);
    };
  }, key);
  await start(p, origin);
  await hint(p, 1);
  await act(p, 'Skip').click();
  await absent(p);
  assert.equal(await milestone(p), null);
  await dig(p).tap();
  assert.deepEqual(await balances(p), [1, 1, 0, 0, 0, 0]);
  const other = await p.context().newPage();
  await other.goto(origin);
  await p.getByText('Take Over Here').click();
  await ready(p);
  await p.waitForTimeout(1100);
  await absent(p);
  assert.equal((await balances(p))[0], 1);
}

export async function verifyTutorial(contextFor, origin) {
  for (const test of [
    hold,
    continuation,
    desktop,
    early,
    skipAndReplay,
    priority,
    handoff,
    unavailable,
  ]) {
    const context = await contextFor();
    try {
      await test(await context.newPage(), origin);
      console.log('Mole browser regression passed', test.name);
    } finally {
      await context.close();
    }
  }
}
