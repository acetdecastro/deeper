import assert from 'node:assert/strict';
import { verifyAccountLayout } from './account-layout-e2e.mjs';

// The Auth Emulator uses remote GAPI even for localhost. Replace only its
// iframe message transport and suppress the widget's optional CDN styling.
// The Firebase SDK still opens the real emulator popup, which posts to the
// real emulator iframe. Authentication and account linking hit demo-deeper.
async function localPopup(context, origin) {
  assert.equal(origin, 'http://127.0.0.1:5173');
  await context.route(
    /^https:\/\/(fonts\.googleapis\.com|unpkg\.com|example\.invalid)\//,
    (route) =>
      route
        .request()
        .frame()
        .url()
        .startsWith(origin + '/emulator/auth/handler')
        ? route.fulfill({ status: 204 })
        : route.fallback(),
  );
  await context.route('https://apis.google.com/js/api.js', (route) =>
    route
      .request()
      .frame()
      .url()
      .startsWith(origin + '/emulator/auth/iframe')
      ? route.fulfill({
          contentType: 'text/javascript',
          body: `window.gapi = {
            load: (_, options) => options.callback(),
            iframes: { getContext: () => ({ getParentIframe: () => parent.emulatorRelay }) }
          }; window.gapi_onload();`,
        })
      : route.fallback(),
  );
  await context.addInitScript(() => {
    if (window !== top) return;
    async function open({ where, url }, ready) {
      const frame = document.createElement('iframe');
      const loaded = new Promise((resolve) => (frame.onload = resolve));
      const parentHandlers = {},
        frameHandlers = {};
      window.emulatorRelay = {
        register: (key, fn) => (frameHandlers[key] = fn),
        send: (key, data, reply) => {
          if (parentHandlers[key]) reply([parentHandlers[key](data)]);
        },
      };
      frame.hidden = true;
      frame.src = url;
      where.append(frame);
      await loaded;
      return ready({
        restyle() {},
        ping: async () => {},
        register: (key, fn) => (parentHandlers[key] = fn),
        send: (key, data, reply) => {
          const response = frameHandlers[key](data);
          // This SDK throws unconditionally after invoking the storage
          // callback. Isolate that post-callback exception like GAPI does.
          try {
            reply([response]);
          } catch (error) {
            if (!response.webStorageSupport || error.code !== 'auth/internal-error') throw error;
          }
        },
      });
    }
    window.gapi = { iframes: { Iframe: true, getContext: () => ({ open }) } };
  });
}

const button = (page, name) => page.getByRole('button', { name });
const start = (page) => page.locator('.launch-start');
const google = (page) => page.locator('.google-signin');
const dig = (page) => page.locator('.dig:enabled');
const world = (page) => page.getByText('WORLD', { exact: true });
const screen = (page, name) => page.screenshot({ path: 'test-results/auth/' + name + '.png' });
const identity = () => crypto.randomUUID() + '@example.test';
const fakeName = 'Private Emulator Identity';

async function openPopup(page) {
  const opened = page.waitForEvent('popup');
  await google(page).click();
  const popup = await opened;
  await popup.locator('#add-account-button').waitFor();
  const url = new URL(popup.url());
  assert.equal(url.origin, new URL(page.url()).origin);
  assert.equal(url.pathname, '/emulator/auth/handler');
  assert.equal(url.searchParams.get('providerId'), 'google.com');
  return popup;
}

async function choose(popup, email) {
  const close = popup.waitForEvent('close');
  const existing = popup.locator('.js-reuse-account').filter({ hasText: email });
  if (await existing.count()) {
    await existing.click();
  } else {
    await popup.locator('#add-account-button').click();
    await popup.locator('#email-input').fill(email);
    await popup.locator('#display-name-input').fill(fakeName);
    await popup.locator('#profile-photo-input').fill('https://example.invalid/private-photo.png');
    await popup.locator('#sign-in').click();
  }
  await close;
}

// Import once outside the predicate. Playwright can treat a pending Promise
// as truthy and stop polling before the store actually settles.
async function waitForStore(page, predicate) {
  const read = await page.evaluateHandle(
    async () => (await import('/src/stores/gameStore.ts')).useGameStore.getState,
  );
  try {
    await page.waitForFunction(predicate, read);
  } finally {
    await read.dispose();
  }
}

async function ready(page) {
  await dig(page).waitFor();
  await waitForStore(page, (read) => {
    const s = read();
    return s.playerUid && s.profileLoaded && !s.isSecondaryTab;
  });
}

async function miner(page) {
  return page.evaluate(async () => {
    const { auth } = await import('/src/firebase.ts');
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    const state = useGameStore.getState();
    const { SAVE_STORAGE_KEY } = await import('/src/services/persistence.ts');
    const saved = JSON.parse(localStorage[SAVE_STORAGE_KEY]);
    const {
      playerUid,
      ore,
      pendingRawPower,
      unresolvedSubmission,
      totalContributedMeters,
      drillLevel,
      droneLevel,
      capacitorLevel,
      profile,
      lastAcceptedSummary,
      isSecondaryTab,
    } = state;
    if (auth.currentUser?.uid !== playerUid || isSecondaryTab) throw Error('Expected active owner');
    return {
      playerUid,
      guest: auth.currentUser.isAnonymous,
      ore,
      pendingRawPower,
      unresolvedSubmission,
      totalContributedMeters,
      equipment: [drillLevel, droneLevel, capacitorLevel],
      profile,
      lastAcceptedSummary,
      revision: saved.revision,
    };
  });
}

function empty(m) {
  assert.deepEqual(m.equipment, [0, 0, 0]);
  assert(m.ore === 0 && m.pendingRawPower === 0 && m.unresolvedSubmission === null);
}

function countRequests(context) {
  const counts = { signup: 0, popup: 0, google: 0, profile: 0, dig: 0 };
  context.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.endsWith('/accounts:signUp')) counts.signup++;
    if (path.endsWith('/accounts:signInWithIdp')) counts.google++;
    if (path.endsWith('/emulator/auth/handler')) counts.popup++;
    if (path === '/api/profile' && r.method() === 'GET') counts.profile++;
    if (path === '/api/dig') counts.dig++;
  });
  return counts;
}

async function signOut(page, capture = false) {
  await page.locator('.account-signout').click();
  const modal = page.locator('dialog.account-confirm:modal');
  await modal.waitFor();
  assert(await modal.evaluate((d) => d.contains(document.activeElement)));
  await page.locator('.tutorial').waitFor({ state: 'detached' });
  if (capture) await screen(page, 'sign-out');
  await button(modal, 'Sign out').click();
  await start(page).waitFor();
  await page.locator('.google-signin:enabled').waitFor();
  assert(await page.evaluate(async () => !(await import('/src/firebase.ts')).auth.currentUser));
  assert.equal(await page.locator('.dig, .account-status').count(), 0);
}

async function privacy(page, email, owner) {
  const community = await (
    await page.request.get(new URL(page.url()).origin + '/api/community')
  ).json();
  const mine = (row) => row.publicPlayerId === owner.profile.publicPlayerId;
  // The 15-minute leaderboard may not yet contain this player. The live
  // activity feed must contain their real, server-confirmed contribution.
  assert(community.leaderboard.filter(mine).length <= 1);
  assert(community.recentActivity.some(mine));
  for (const row of community.recentActivity.filter(mine)) {
    assert.equal(row.displayName, owner.profile.displayName);
    assert.equal(row.countryCode, owner.profile.countryCode);
  }
  const publicText = JSON.stringify(community) + (await page.locator('body').innerText());
  for (const field of [
    email,
    owner.playerUid,
    fakeName,
    'private-photo',
    'accessToken',
    'idToken',
  ]) {
    assert(!publicText.includes(field), 'Private account details leaked');
  }
  assert(
    await page.evaluate(() =>
      [localStorage, sessionStorage].every((storage) =>
        Object.keys(storage)
          .filter((k) => k.startsWith('deeper:'))
          .every(
            (k) =>
              !/example\.test|private-photo|idToken|accessToken|refreshToken/i.test(storage[k]),
          ),
      ),
    ),
  );
}

async function recovery(context, origin) {
  const count = countRequests(context);
  const page = await context.newPage();
  await page.goto(origin);
  await page.locator('.google-signin:enabled').waitFor();
  await verifyAccountLayout(page, 'launch');
  assert.deepEqual(count, { signup: 0, popup: 0, google: 0, profile: 0, dig: 0 });
  assert(
    await page.evaluate(
      () => !localStorage['deeper:save:v2'] && !localStorage['deeper:active_tab'],
    ),
  );
  const message = page.locator('.account-message[role=status]');
  const popup = await openPopup(page);
  assert(await google(page).isDisabled());
  await google(page).evaluate((el) => {
    el.click();
    el.click();
  });
  await screen(page, 'loading');
  await popup.close();
  await message.filter({ hasText: /cancel/i }).waitFor();
  await screen(page, 'cancelled');
  assert.equal(count.popup, 1);
  assert(await start(page).isEnabled());
  await page.evaluate(() => {
    window.restoreOpen = window.open;
    window.open = () => null;
  });
  await google(page).click();
  await message.filter({ hasText: /blocked|pop-up/i }).waitFor();
  await screen(page, 'blocked');
  assert(await start(page).isEnabled());
  await page.evaluate(() => {
    window.open = window.restoreOpen;
  });
  await page.route('**/accounts:signInWithIdp?**', (route) => route.abort('internetdisconnected'));
  await choose(await openPopup(page), identity());
  await message
    .filter({ hasText: /network|connection|online|offline|unavailable|internet/i })
    .waitFor();
  await screen(page, 'offline');
  assert.equal(count.signup + count.profile + count.dig, 0);
  await start(page).click();
  await ready(page);
  assert.equal(count.signup, 1);
  const guest = await miner(page);
  assert(guest.guest);
  empty(guest);
  console.log(
    'Auth Emulator popup cancellation, blocked popup, interrupted network and guest recovery passed',
  );
}

// Grant a local test balance, then use the ordinary game and real server to
// buy all three upgrades, confirm meters, and leave a retryable submission.
async function progress(page, origin) {
  await page.evaluate(async () => {
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    useGameStore.setState({ ore: 720, pendingRawPower: 720 });
    for (const id of ['drill', 'drone', 'capacitor']) {
      if (!useGameStore.getState().purchaseUpgrade(id)) throw Error('Fixture upgrade failed');
    }
  });
  const sync = button(page, /sync now/i).first();
  const posted = page.waitForResponse(origin + '/api/dig');
  await sync.click();
  const receipt = await (await posted).json();
  assert(receipt.acceptedDeltaMeters > 0);
  await world(page).click();
  const updated = page.waitForResponse(
    (r) => r.url() === origin + '/api/profile' && r.request().method() === 'POST',
  );
  await page.locator('#country-select').selectOption('PH');
  assert.equal((await updated).status(), 200);
  await page.waitForFunction(
    async () =>
      (await import('/src/stores/gameStore.ts')).useGameStore.getState().profile?.countryCode ===
      'PH',
  );
  await page.getByRole('navigation').getByText('DIG', { exact: true }).click();
  await dig(page).click();
  await page.evaluate(async () => {
    (await import('/src/stores/gameStore.ts')).useGameStore.setState({ manualCooldownUntil: 0 });
  });
  await page.route('**/api/dig', (route) => route.abort('internetdisconnected'));
  await sync.click();
  await page.waitForFunction(async () => {
    const s = (await import('/src/stores/gameStore.ts')).useGameStore.getState();
    return s.unresolvedSubmission && !s.isSyncing;
  });
  await world(page).click();
  await google(page).scrollIntoViewIfNeeded();
}

async function linking(context, origin, email) {
  const page = await context.newPage();
  const count = countRequests(context);
  await page.goto(origin);
  await start(page).click();
  await ready(page);
  await progress(page, origin);
  await screen(page, 'guest');
  await verifyAccountLayout(page, 'guest');
  const before = await miner(page);
  assert(before.guest && before.ore > 0 && before.pendingRawPower > 0);
  assert.deepEqual(before.equipment, [1, 1, 1]);
  assert(before.profile?.countryCode === 'PH' && before.profile.totalMeters > 0);
  assert(before.unresolvedSubmission?.playerUid === before.playerUid);
  await choose(await openPopup(page), email);
  await page.getByText('Google account linked.', { exact: true }).waitFor();
  await screen(page, 'linked-success');
  const linked = await miner(page);
  assert(!linked.guest && linked.playerUid === before.playerUid);
  assert.deepEqual(linked.profile, before.profile);
  assert.deepEqual(linked.equipment, before.equipment);
  assert.equal(linked.totalContributedMeters, before.totalContributedMeters);
  assert.deepEqual(linked.lastAcceptedSummary, before.lastAcceptedSummary);
  assert(
    linked.revision.writer === before.revision.writer &&
      linked.revision.sequence >= before.revision.sequence,
  );
  assert(linked.unresolvedSubmission?.submissionId === before.unresolvedSubmission.submissionId);
  assert(linked.unresolvedSubmission.playerUid === before.playerUid);
  // The drone may keep earning while the popup is open.
  assert(linked.ore >= before.ore);
  assert(
    Math.abs(linked.ore - before.ore - (linked.pendingRawPower - before.pendingRawPower)) < 1e-5,
  );
  await verifyAccountLayout(page, 'linked');
  await privacy(page, email, linked);
  await page.locator('.account-signout').scrollIntoViewIfNeeded();
  await screen(page, 'linked-profile');

  await signOut(page, true);
  assert.equal(count.signup, 1);
  await page.unroute('**/api/dig');
  const submitted = count.dig;
  await choose(await openPopup(page), identity());
  await ready(page);
  const other = await miner(page);
  assert(!other.guest && other.playerUid !== linked.playerUid && !other.profile);
  empty(other);
  assert.equal(count.dig, submitted, 'Old submission replayed on another miner');
  await screen(page, 'other-miner');
  await world(page).click();
  await signOut(page);

  // Force the real profile GET to snapshot the account before the restored
  // submission reaches the server, but deliver it after confirmation.
  const captured = Promise.withResolvers();
  const release = Promise.withResolvers();
  // Keep interception active until the held route is fulfilled.
  const holdProfile = async (route) => {
    const response = await route.fetch();
    captured.resolve((await response.json()).profile.totalMeters);
    await release.promise;
    await route.fulfill({ response });
  };
  await page.route('**/api/profile', holdProfile);
  await page.route(
    '**/api/dig',
    async (route) => {
      await captured.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const retry = page.waitForResponse(origin + '/api/dig');
  await choose(await openPopup(page), email);
  await ready(page);
  const result = await (await retry).json();
  assert(result.submissionId === before.unresolvedSubmission.submissionId);
  assert.equal(result.player.publicPlayerId, before.profile.publicPlayerId);
  assert.equal(result.rejectedRawPower, 0);
  assert((await captured.promise) < result.player.totalMeters);
  await waitForStore(page, (read) => read().profileLoading && !read().isSyncing);
  const confirmed = await miner(page);
  assert.equal(confirmed.profile.totalMeters, confirmed.totalContributedMeters);
  assert(confirmed.totalContributedMeters >= result.player.totalMeters);
  release.resolve();
  await waitForStore(page, (read) => !read().profileLoading);
  await page.unroute('**/api/profile', holdProfile);
  const restored = await miner(page);
  assert.equal(restored.profile.totalMeters, confirmed.totalContributedMeters);
  assert.equal(restored.totalContributedMeters, confirmed.totalContributedMeters);
  console.log(
    'Delayed profile preserved retry total',
    await captured.promise,
    '→',
    restored.profile.totalMeters,
  );
  assert(restored.playerUid === linked.playerUid && !restored.guest);
  assert.deepEqual(restored.equipment, linked.equipment);
  assert(restored.ore >= linked.ore);
  assert.equal(count.signup, 1);
  await screen(page, 'restored-miner');
  await page.reload();
  await ready(page);
  await waitForStore(page, (read) => !read().isSyncing && !read().profileLoading);
  assert.equal(await page.locator('.first-descent').count(), 0);
  const returning = await miner(page);
  assert(returning.playerUid === linked.playerUid && !returning.guest);
  assert.equal(returning.profile.publicPlayerId, linked.profile.publicPlayerId);
  assert.equal(returning.profile.totalMeters, returning.totalContributedMeters);
  assert.equal(count.signup, 1);
  assert.equal(count.popup, 3);
  await world(page).click();
  await page.locator('.account-status').scrollIntoViewIfNeeded();
  await screen(page, 'returning');
  console.log(
    'Same-UID link, profile, equipment, receipts, privacy, sign-out, isolation and recovery passed',
  );
  return returning;
}

// Exercise the actual popup, owner and checkpoint paths while Mole is active.
const tutorial = (page) => page.evaluate(() => localStorage.getItem('deeper:ui:tutorial:v1'));
async function tutorialIdentity(context, origin, guest) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  const counts = countRequests(context);
  await page.goto(origin);
  const first = page.locator('.tutorial[data-step="1"]');
  let original;
  if (guest) {
    await start(page).click();
    await ready(page);
    await first.waitFor();
    original = (await miner(page)).playerUid;
  }
  const popup = await openPopup(page);
  await page.locator('.tutorial').waitFor({ state: 'detached' });
  await choose(popup, identity());
  if (guest) await page.getByText('Google account linked.', { exact: true }).waitFor();
  await ready(page);
  await first.waitFor();
  const connected = await miner(page);
  assert(!connected.guest);
  if (guest) assert.equal(connected.playerUid, original);
  assert.equal(await tutorial(page), 'dig');
  await page.locator('.account-signout').click();
  await page.locator('dialog.account-confirm:modal').waitFor();
  await first.waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await first.waitFor();
  await signOut(page);
  await choose(await openPopup(page), identity());
  await ready(page);
  assert.notEqual((await miner(page)).playerUid, connected.playerUid);
  await page.waitForTimeout(1000);
  assert.equal(await tutorial(page), 'skipped');
  assert.equal(await page.locator('.tutorial, [data-tutorial-target]').count(), 0);
  await page.locator('.how-to-play').click();
  await first.waitFor();
  await button(first, 'Skip').click();
  assert.equal(counts.signup, guest ? 1 : 0);
  assert.equal(counts.dig, 0);
  console.log(
    guest ? 'Mole guest linking passed' : 'Mole fresh Google entry passed',
    'and account switch retired the old hint',
  );
}

async function newDevice(context, origin, email, known) {
  const page = await context.newPage();
  const count = countRequests(context);
  await page.goto(origin);
  await page.locator('.google-signin:enabled').waitFor();
  await page.evaluate(() => {
    window.descents = 0;
    const controls = document.querySelector('.launch-controls');
    new MutationObserver(() => {
      if (controls.ariaBusy === 'true') window.descents++;
    }).observe(controls, { attributes: true, attributeFilter: ['aria-busy'] });
  });
  const popup = await openPopup(page);
  await google(page).evaluate((el) => {
    el.click();
    el.click();
  });
  await choose(popup, email);
  await ready(page);
  const m = await miner(page);
  assert(!m.guest && m.playerUid === known.playerUid);
  assert.equal(await tutorial(page), null);
  assert.deepEqual(m.profile, known.profile);
  assert.equal(m.totalContributedMeters, known.totalContributedMeters);
  empty(m);
  assert.equal(await page.evaluate(() => window.descents), 1);
  assert.deepEqual(count, { signup: 0, popup: 1, google: 1, profile: 1, dig: 0 });
  await world(page).click();
  await page.locator('.account-status').scrollIntoViewIfNeeded();
  await screen(page, 'new-device');
  console.log(
    'Existing Google miner on a new device passed with one popup, descent and profile request',
  );
}

export async function collision(context, origin, email, emptyGuest, expectedUid) {
  const page = await context.newPage();
  await page.goto(origin);
  await start(page).click();
  await ready(page);
  if (!emptyGuest) await dig(page).tap();
  const guest = await miner(page);
  await world(page).click();
  await choose(await openPopup(page), email);
  const modal = page.locator('dialog.account-confirm:modal');
  await modal.waitFor();
  assert(await modal.evaluate((d) => d.contains(document.activeElement)));
  const change = button(modal, 'Sign in to existing miner');
  assert(await change.isEnabled());
  if (emptyGuest) {
    await screen(page, 'collision-switch');
    const checkpoint = await page.evaluate(() => localStorage['deeper:save:v2']);
    await page.route('**/api/profile', (route) => route.fulfill({ json: {} }), { times: 1 });
    await change.click();
    await page
      .locator('.account-message[role=status]')
      .filter({ hasText: /guest protected/i })
      .waitFor();
    assert.equal((await miner(page)).playerUid, guest.playerUid);
    assert.equal(await page.evaluate(() => localStorage['deeper:save:v2']), checkpoint);
    await choose(await openPopup(page), email);
    await modal.waitFor();
    await change.click();
    await start(page).waitFor();
    await choose(await openPopup(page), email);
    await ready(page);
    const switched = await miner(page);
    assert(!switched.guest && switched.playerUid !== guest.playerUid);
    assert.equal(switched.playerUid, expectedUid);
    empty(switched);
  } else {
    await screen(page, 'collision');
    await button(modal, 'Keep playing as guest').click();
    const kept = await miner(page);
    assert(
      kept.guest && kept.playerUid === guest.playerUid && kept.ore === guest.ore && kept.ore > 0,
    );
    assert.equal(kept.pendingRawPower, guest.pendingRawPower);

    const confirmLoss = async () => {
      await choose(await openPopup(page), email);
      await change.click();
      await modal.getByText('LEAVE GUEST MINER?').waitFor();
      assert.match(await modal.innerText(), /cannot be merged/i);
      assert.match(await modal.innerText(), /cannot be undone/i);
      assert(await button(modal, 'Cancel').evaluate(el => el === document.activeElement));
    };
    await confirmLoss();
    await button(modal, 'Cancel').click();
    const cancelled = await miner(page);
    assert.equal(cancelled.playerUid, guest.playerUid);
    assert.equal(cancelled.ore, guest.ore);
    assert.equal(cancelled.pendingRawPower, guest.pendingRawPower);

    // An unresolved receipt must stay with its guest through the checkpoint.
    await confirmLoss();
    const id = await page.evaluate(async () => {
      const { useGameStore: store } = await import('/src/stores/gameStore.ts');
      const submissionId = crypto.randomUUID();
      store.setState({
        pendingRawPower: 5,
        drillLevel: 1,
        unresolvedSubmission: {
          playerUid: store.getState().playerUid, kind: 'rawPower', amount: 5,
          submissionId, createdAt: Date.now(),
        },
        nextRetryAt: Date.now() + 60000, dirty: true,
      });
      return submissionId;
    });
    await button(modal, 'Discard guest progress and continue').click();
    await start(page).waitFor();
    await choose(await openPopup(page), email);
    await ready(page);
    const switched = await miner(page);
    assert(!switched.guest && switched.playerUid === expectedUid);
    empty(switched);
    const parked = await page.evaluate(async (uid) => {
      const {ledgerName} = await import('/src/services/generation.ts');
      return new Promise((resolve, reject) => {
        const open = indexedDB.open(ledgerName);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction(ledgerName).objectStore(ledgerName).get('miner:' + uid);
          read.onsuccess = () => resolve(JSON.parse(read.result));
          read.onerror = () => reject(read.error);
          db.close();
        };
      });
    }, guest.playerUid);
    assert.equal(parked.playerUid, guest.playerUid);
    assert.equal(parked.drillLevel, 1);
    assert.equal(parked.unresolvedSubmission.submissionId, id);
    assert.equal(parked.unresolvedSubmission.playerUid, guest.playerUid);
  }
}

async function multipleTabs(context, origin) {
  const owner = await context.newPage();
  const contender = await context.newPage();
  await Promise.all([owner.goto(origin), contender.goto(origin)]);
  const email = identity();
  const first = await openPopup(owner);
  const second = await openPopup(contender);
  await choose(second, identity());
  await contender
    .locator('.account-message')
    .filter({ hasText: /another tab/i })
    .waitFor();
  assert(
    await contender.evaluate(async () => !(await import('/src/firebase.ts')).auth.currentUser),
  );
  await choose(first, email);
  await ready(owner);
  const m = await miner(owner);
  await contender.waitForFunction(async () => {
    const user = (await import('/src/firebase.ts')).auth.currentUser;
    return !!user && user.uid === JSON.parse(localStorage['deeper:save:v2'] || 'null')?.playerUid;
  });
  assert.equal(await dig(contender).count(), 0);
  assert(
    !m.guest &&
      (await owner.evaluate(
        async (email) => (await import('/src/firebase.ts')).auth.currentUser.email === email,
        email,
      )),
  );

  // Opening a third gameplay tab transfers the lock. The original owner
  // must lose its stale takeover option when this new owner signs out.
  const secondary = owner;
  const current = await context.newPage();
  await current.goto(origin);
  await button(secondary, 'Take Over Here').waitFor();
  await ready(current);
  await world(current).click();
  await signOut(current);
  await secondary.getByText('Miner session changed').waitFor();
  assert.equal(await button(secondary, 'Take Over Here').count(), 0);
  assert.equal(await dig(secondary).count(), 0);
  await screen(secondary, 'multi-tab');
  await button(secondary, 'Reload').click();
  await start(secondary).waitFor();
  assert(await secondary.evaluate(() => JSON.parse(localStorage['deeper:save:v2']).signedOut));
  console.log('Contending popups, auth propagation and stale takeover after sign-out passed');
}

// Model a separate Firebase client signing out while the active tab has
// unsaved ore and the server has committed a request whose reply is late.
async function externalChange(context, origin) {
  const tab = await context.newPage();
  const email = identity();
  await tab.goto(origin);
  await choose(await openPopup(tab), email);
  await ready(tab);
  const page = await context.newPage();
  await page.goto(origin);
  await button(tab, 'Take Over Here').waitFor();
  await ready(page);
  const before = await miner(page);
  const sent = Promise.withResolvers();
  const resume = Promise.withResolvers();
  await page.route(
    '**/api/dig',
    async (route) => {
      const reply = await route.fetch();
      sent.resolve(await reply.json());
      await resume.promise;
      await route.fulfill({ response: reply });
    },
    { times: 1 },
  );
  await dig(page).focus();
  await page.keyboard.down('Space');
  const inFlight = page.waitForRequest(origin + '/api/dig');
  await button(page, /sync now/i)
    .first()
    .evaluate((el) => el.click());
  await inFlight;
  const receipt = await sent.promise;
  assert(receipt.acceptedDeltaMeters > 0);
  await page.waitForFunction(
    async (amount) =>
      (await import('/src/stores/gameStore.ts')).useGameStore.getState().ore > amount,
    receipt.acceptedRawPower,
  );
  await tab.evaluate(async () => (await import('/src/firebase.ts')).auth.signOut());
  await page.getByText('Miner session changed').waitFor();
  await page.keyboard.up('Space');
  assert.equal(await dig(page).count(), 0);
  const saved = await page.evaluate(() => JSON.parse(localStorage['deeper:save:v2']));
  assert(saved.playerUid === before.playerUid && saved.ore > receipt.acceptedRawPower);
  assert(saved.unresolvedSubmission?.playerUid === before.playerUid);
  assert(saved.unresolvedSubmission.submissionId === receipt.submissionId);
  resume.resolve();
  await tab.close();
  await button(page, 'Reload').click();
  const replay = page.waitForResponse(origin + '/api/dig');
  await choose(await openPopup(page), email);
  await ready(page);
  const confirmation = await (await replay).json();
  assert(confirmation.alreadyApplied && confirmation.submissionId === receipt.submissionId);
  assert.equal((await miner(page)).ore, saved.ore);
  console.log(
    'External sign-out during Hold-to-Dig, late response and same-ID reconciliation passed',
  );
}

// Exercise the legacy bridge during a popup, then fail the signed-out write
// and finally close the owner after a successful checkpoint but before the
// SDK can clear its session. Neither failure may strand this miner's ore.
async function interrupted(context, origin) {
  const page = await context.newPage();
  await page.goto(origin);
  await start(page).click();
  await ready(page);
  await dig(page).tap();
  const guest = await miner(page);
  await world(page).click();
  const popup = await openPopup(page);
  const legacy = await context.newPage();
  await legacy.route('**/old-client', (route) =>
    route.fulfill({ contentType: 'text/html', body: '' }),
  );
  await legacy.goto(origin + '/old-client');
  await legacy.evaluate(() => localStorage.setItem('deeper:active_tab', crypto.randomUUID()));
  await page.getByText('Older tab detected').waitFor();
  const email = identity();
  await choose(popup, email);
  await page.getByText('Google account linked.', { exact: true }).waitFor();
  assert(
    await page.evaluate(
      async () => (await import('/src/stores/gameStore.ts')).useGameStore.getState().isSecondaryTab,
    ),
  );
  await legacy.close();
  await button(page, 'Keep this progress').click();
  const linked = await miner(page);
  assert(!linked.guest && linked.playerUid === guest.playerUid && linked.ore === 1);

  const confirm = async () => {
    await page.locator('.account-signout').click();
    await button(page.locator('dialog.account-confirm'), 'Sign out').click();
  };
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, raw) {
      if (key === 'deeper:save:v2' && JSON.parse(raw).signedOut) {
        Storage.prototype.setItem = set;
        throw new DOMException('Test quota failure', 'QuotaExceededError');
      }
      return set.call(this, key, raw);
    };
  });
  await confirm();
  await page.locator('.account-message').filter({ hasText: /save/ }).waitFor();
  const kept = await miner(page);
  assert(!kept.guest && kept.playerUid === guest.playerUid && kept.ore === 1);

  await page.evaluate(async () => {
    const { auth } = await import('/src/firebase.ts');
    auth.signOut = () =>
      new Promise(() => {
        window.signOutReached = true;
      });
  });
  await confirm();
  await page.waitForFunction(() => window.signOutReached);
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto(origin);
  await reopened.getByText('Resume your Google miner').waitFor();
  await start(reopened).click();
  await ready(reopened);
  const restored = await miner(reopened);
  assert(!restored.guest && restored.playerUid === guest.playerUid && restored.ore === 1);
  // The same interrupted marker also supports signing out from launch.
  await world(reopened).click();
  await reopened.evaluate(async () => {
    const { auth } = await import('/src/firebase.ts');
    auth.signOut = () =>
      new Promise(() => {
        window.signOutReached = true;
      });
  });
  await reopened.locator('.account-signout').click();
  await button(reopened.locator('dialog.account-confirm'), 'Sign out').click();
  await reopened.waitForFunction(() => window.signOutReached);
  await reopened.close();
  const launch = await context.newPage();
  await launch.goto(origin);
  await launch.getByText('Resume your Google miner').waitFor();
  await signOut(launch);
  assert(
    await launch.evaluate(() => {
      const marker = JSON.parse(localStorage['deeper:save:v2']);
      return marker.signedOut && !marker.signOutPending;
    }),
  );
  await choose(await openPopup(launch), email);
  await ready(launch);
  const original = await miner(launch);
  assert(original.playerUid === restored.playerUid && original.ore === restored.ore);
  console.log('Legacy ownership, failed sign-out write and interrupted checkpoint recovery passed');
}

// Before the first connection there is no UID to reassign. Earn offline,
// reconnect without a page reload and bind the same save once.
async function firstConnection(context, origin) {
  const page = await context.newPage();
  const counts = countRequests(context);
  await page.route('**/accounts:signUp?**', (route) => route.abort('internetdisconnected'));
  await page.goto(origin);
  const popup = await openPopup(page);
  await page.reload();
  await popup.close();
  await start(page).waitFor();
  assert.equal(counts.profile + counts.signup + counts.dig, 0);
  await start(page).click();
  await dig(page).tap();
  await world(page).click();
  const retry = button(page, 'Retry connection');
  await retry.waitFor();
  await page.unroute('**/accounts:signUp?**');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByRole('navigation').getByText('DIG', { exact: true }).click();
  await ready(page);
  const connected = await miner(page);
  assert(connected.guest && connected.ore === 1 && connected.pendingRawPower === 1);
  assert.equal(counts.signup, 2, 'One offline attempt and one successful reconnection');
  assert.equal(counts.profile, 1);
  assert.equal(counts.dig, 0);
  console.log('Popup reload and offline guest reconnection passed');
}

// Retain the emulator session while simulating removal of the game save.
// An HTTP 200 alone must never authorize replacing that anonymous miner.
async function orphanedGuest(context, origin) {
  const guest = await context.newPage();
  await guest.goto(origin);
  await start(guest).click();
  await ready(guest);
  const original = await miner(guest);
  await guest.close();

  const page = await context.newPage();
  await page.route('**/empty-browser', (route) =>
    route.fulfill({ contentType: 'text/html', body: '' }),
  );
  await page.goto(origin + '/empty-browser');
  await page.evaluate(async () => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('deeper:')) localStorage.removeItem(key);
    await new Promise((resolve, reject) => {
      const deletion = indexedDB.deleteDatabase('deeper:commits');
      deletion.onsuccess = resolve;
      deletion.onerror = reject;
    });
  });
  await page.goto(origin);
  const email = identity();
  const count = countRequests(context);
  for (const json of [{}, { exists: true, profile: null }]) {
    await page.route('**/api/profile', (route) => route.fulfill({ json }), { times: 1 });
    await choose(await openPopup(page), email);
    await page
      .locator('.account-message[role=status]')
      .filter({ hasText: /guest protected/i })
      .waitFor();
    assert(await start(page).isEnabled());
    assert(
      await page.evaluate(async (uid) => {
        const { auth } = await import('/src/firebase.ts');
        return (
          auth.currentUser?.uid === uid &&
          auth.currentUser.isAnonymous &&
          localStorage.getItem('deeper:save:v2') === null
        );
      }, original.playerUid),
    );
  }
  assert.equal(count.dig + count.signup, 0);
  await choose(await openPopup(page), email);
  await ready(page);
  const restored = await miner(page);
  assert(!restored.guest && restored.playerUid !== original.playerUid);
  console.log('Missing local save, ambiguous profile protection and explicit absence retry passed');
}

// Delay only delivery of the SDK's null session in the waiting tabs. The owner
// performs the real emulator sign-out. No timer determines who gets the lock.
async function waitingLaunch(context, origin) {
  const owner = await context.newPage();
  const before = await context.newPage();
  const during = await context.newPage();
  const fallback = await context.newPage();
  const waiting = [before, during, fallback];
  await fallback.route(/\/src\/launch\/Launch\.tsx(?:\?|$)/, (route) => route.abort());
  await Promise.all([owner, ...waiting].map((page) => page.goto(origin)));
  await fallback.locator('.guest-fallback').waitFor();
  const email = identity();
  await choose(await openPopup(owner), email);
  await ready(owner);
  await world(owner).click();
  for (const tab of waiting) {
    await tab.waitForFunction(async () => !!(await import('/src/firebase.ts')).auth.currentUser);
    await tab.evaluate(async () => {
      const { auth } = await import('/src/firebase.ts');
      const { useGameStore } = await import('/src/stores/gameStore.ts');
      window.activations = 0;
      useGameStore.subscribe((s) => {
        if (s.hydrated && !s.isSecondaryTab) window.activations++;
      });
      const update = auth._updateCurrentUser.bind(auth);
      const delivery = Promise.withResolvers();
      window.deliver = delivery.resolve;
      auth._updateCurrentUser = async (user, ...args) => {
        if (!user) await delivery.promise;
        return update(user, ...args);
      };
    });
  }
  for (const tab of [before, during]) await tab.getByText('Resume your Google miner').waitFor();
  const counts = countRequests(context);
  await owner.evaluate(async () => {
    const { auth } = await import('/src/firebase.ts');
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    useGameStore.setState({ ore: 123, pendingRawPower: 63, drillLevel: 1 });
    const visibility = useGameStore.getState().saveVisibility;
    const park = visibility.park;
    visibility.park = async (uid) => {
      await park(uid);
      await new Promise((resolve) => {
        window.publish = resolve;
      });
    };
    const logout = auth.signOut.bind(auth);
    auth.signOut = async () => {
      await new Promise((resolve) => {
        window.complete = resolve;
      });
      return logout();
    };
  });
  await owner.locator('.account-signout').click();
  await button(owner.locator('dialog.account-confirm'), 'Sign out').click();
  const queued = (n) =>
    owner.waitForFunction(
      async (n) =>
        (await navigator.locks.query()).pending.filter((l) => l.name === 'deeper:game').length ===
        n,
      n,
    );
  await owner.waitForFunction(() => !!window.publish);
  await start(before).click();
  await queued(1);
  await owner.evaluate(() => window.publish());
  await owner.waitForFunction(() => !!window.complete);
  await start(during).click();
  await fallback.locator('.guest-fallback').click();
  await queued(3);
  await owner.evaluate(() => window.complete());
  await start(owner).waitFor();
  for (const tab of waiting) {
    await tab.getByText('Miner session changed').waitFor();
    assert(
      await tab.evaluate(async () => {
        const { auth } = await import('/src/firebase.ts');
        const saved = JSON.parse(localStorage['deeper:save:v2']);
        return (
          auth.currentUser &&
          !window.activations &&
          saved.signedOut &&
          !saved.signOutPending &&
          !saved.ore &&
          !saved.pendingRawPower &&
          !saved.playerUid
        );
      }),
    );
    await tab.evaluate(() => window.deliver());
    await tab.waitForFunction(async () => !(await import('/src/firebase.ts')).auth.currentUser);
    assert.equal(await tab.evaluate(() => window.activations), 0);
  }
  assert.equal(counts.dig + counts.signup + counts.profile, 0);
  const marker = await owner.evaluate(() => localStorage['deeper:save:v2']);
  await owner.reload();
  await start(owner).waitFor();
  assert.equal(await owner.evaluate(() => localStorage['deeper:save:v2']), marker);
  await choose(await openPopup(owner), email);
  await ready(owner);
  const returned = await miner(owner);
  assert.equal(returned.ore, 123);
  assert.deepEqual(returned.equipment, [1, 0, 0]);
  console.log(
    'Three waiting launches, download fallback, delayed logout and deliberate restoration passed',
  );
}

// Hold only the outgoing document's last Firebase step. The collision,
// empty-profile check, Web Locks, archive and marker are the real flow.
async function interruptedGuestRecovery(context, origin, email, fallback = false) {
  const counts = countRequests(context);
  const page = await context.newPage();
  await page.goto(origin);
  await start(page).click();
  await ready(page);
  const guest = await miner(page);
  assert(guest.guest && guest.profile === null);
  empty(guest);
  await world(page).click();
  await choose(await openPopup(page), email);
  const modal = page.locator('dialog.account-confirm:modal');
  await modal.waitFor();
  await page.evaluate(async () => {
    const { auth } = await import('/src/firebase.ts');
    auth.signOut = () =>
      new Promise(() => {
        window.leavingGuest = true;
      });
  });
  await button(modal, 'Sign in to existing miner').click();
  await page.waitForFunction(() => window.leavingGuest);
  const marker = await page.evaluate(() => localStorage['deeper:save:v2']);
  assert(JSON.parse(marker).signOutPending);
  if (!fallback) {
    const waiting = await context.newPage();
    await waiting.goto(origin);
    await start(waiting).click();
    await waiting.getByText('Waiting for the other tab').waitFor();
    assert.equal(await dig(waiting).count(), 0);
    assert.equal(await waiting.evaluate(() => localStorage['deeper:save:v2']), marker);
    await waiting.close();
  }
  await page.close();

  const tab = await context.newPage();
  if (fallback) await tab.route(/\/src\/launch\/Launch\.tsx(?:\?|$)/, (route) => route.abort());
  const action = fallback ? tab.locator('.guest-fallback') : start(tab);
  await tab.goto(origin);
  await action.waitFor();
  await tab.reload();
  await action.waitFor();
  assert.equal(await tab.evaluate(() => localStorage['deeper:save:v2']), marker);
  if (fallback) {
    // Serve only local art as cached files. Firebase and the API are offline.
    await tab.route(origin + '/assets/deeper/**', async (route) =>
      route.fulfill({ response: await route.fetch({ maxRedirects: 0 }) }),
    );
    await context.setOffline(true);
    assert.equal(await tab.evaluate(() => navigator.onLine), false);
    // Hold the SDK readiness signal until after the deliberate fallback click.
    await tab.evaluate(async () => {
      const { auth } = await import('/src/firebase.ts');
      const ready = auth.authStateReady();
      const gate = Promise.withResolvers();
      auth.authStateReady = async () => {
        window.settle = gate.resolve;
        await gate.promise;
        await ready;
      };
    });
  } else {
    // A transient missing archive must not mint an empty replacement.
    await tab.evaluate(() => {
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (key) {
        if (this.name === 'deeper:commits' && String(key).startsWith('miner:')) {
          IDBObjectStore.prototype.get = get;
          return get.call(this, 'missing');
        }
        return get.call(this, key);
      };
    });
  }
  await action.click();
  if (fallback) {
    await tab.waitForFunction(() => !!window.settle);
    assert.equal(await dig(tab).count(), 0);
    assert.equal(await tab.evaluate(() => localStorage['deeper:save:v2']), marker);
    await tab.evaluate(() => window.settle());
  } else {
    await tab.getByText('Save unavailable').waitFor();
    await tab.locator('.first-descent').waitFor({ state: 'detached' });
    assert.equal(await dig(tab).count(), 0);
    assert.equal(await tab.evaluate(() => localStorage['deeper:save:v2']), marker);
    await screen(tab, 'guest-checkpoint-retry');
    await button(tab.locator('.tab-notice'), 'Retry').click();
  }
  await dig(tab).waitFor();
  await tab.waitForFunction(() => localStorage.getItem('deeper:ui:tutorial:v1') === 'skipped');
  assert.equal(await tab.locator('.tutorial').count(), 0);
  const restored = await miner(tab);
  assert(restored.guest && restored.playerUid === guest.playerUid);
  empty(restored);
  const label = fallback ? 'guest-fallback-offline' : 'guest-resumed';
  await dig(tab).tap();
  await tab.waitForFunction(() => JSON.parse(localStorage['deeper:save:v2']).ore === 1);
  assert.equal((await miner(tab)).pendingRawPower, 1);
  assert.equal(counts.dig, 0);
  await screen(tab, label);
  await tab.close();
  await context.setOffline(false);

  const next = await context.newPage();
  const sent = next.waitForResponse(origin + '/api/dig');
  await next.goto(origin);
  await ready(next);
  assert.equal((await (await sent).json()).rejectedRawPower, 0);
  await next.waitForFunction(async () => {
    const { useGameStore } = await import('/src/stores/gameStore.ts');
    return useGameStore.getState().totalContributedMeters === 1;
  });
  await next.reload();
  await ready(next);
  const returned = await miner(next);
  assert(returned.guest && returned.playerUid === guest.playerUid);
  assert.equal(returned.ore, 1);
  assert.equal(returned.pendingRawPower, 0);
  assert.equal(returned.unresolvedSubmission, null);
  assert.equal(returned.totalContributedMeters, 1);
  assert.equal(counts.signup, 1);
  assert.equal(counts.dig, 1);
  await world(next).click();
  await next.locator('.account-status').scrollIntoViewIfNeeded();
  await screen(next, label + '-synced');
  console.log(
    label,
    'interrupted switch recovered on original UID, one signup and one 1m submission',
  );
  return { marker, uid: guest.playerUid };
}

// Replay the interrupted marker in independent browser profiles. Neither
// unrelated emulator account may turn it into an active save.
async function unrelatedSession(context, origin, checkpoint, email) {
  const page = await context.newPage();
  await page.goto(origin);
  if (email) await choose(await openPopup(page), email);
  else await start(page).click();
  await ready(page);
  const other = await miner(page);
  assert(other.playerUid !== checkpoint.uid && other.guest === !email);
  const counts = countRequests(context);
  await page.addInitScript((marker) => {
    if (window === top) localStorage['deeper:save:v2'] = marker;
  }, checkpoint.marker);
  await page.reload();
  await start(page).waitFor();
  await page.waitForFunction(
    async (uid) => (await import('/src/firebase.ts')).auth.currentUser?.uid === uid,
    other.playerUid,
  );
  if (email) await page.getByText('Resume your Google miner').waitFor();
  await start(page).click();
  await page.getByText('Save unavailable').waitFor();
  assert.equal(await dig(page).count(), 0);
  assert.equal(await page.evaluate(() => localStorage['deeper:save:v2']), checkpoint.marker);
  if (email) {
    // A failed download offers only guest entry, even to a Google session.
    await page.route(/\/src\/launch\/Launch\.tsx(?:\?|$)/, (route) => route.abort());
    await page.reload();
    await page.locator('.guest-fallback').click();
    await page.getByText('Miner session changed').waitFor();
    assert.equal(await dig(page).count(), 0);
    assert.equal(await page.evaluate(() => localStorage['deeper:save:v2']), checkpoint.marker);
  }
  assert.equal(counts.dig + counts.signup + counts.profile, 0);
  console.log('Unrelated', email ? 'Google' : 'anonymous', 'UID blocked without writes or signup');
}

export async function verifyAccounts(contextFor, origin) {
  async function isolated(test, ...args) {
    const context = await contextFor();
    await localPopup(context, origin);
    try {
      return await test(context, origin, ...args);
    } finally {
      await context.close();
    }
  }
  await isolated(recovery);
  await isolated(firstConnection);
  const email = identity();
  const owner = await isolated(linking, email);
  await isolated(newDevice, email, owner);
  await isolated(collision, email, false, owner.playerUid);
  await isolated(collision, email, true, owner.playerUid);
  console.log('Credential collision with valuable and empty guests passed');
  const checkpoint = await isolated(interruptedGuestRecovery, email);
  await isolated(unrelatedSession, checkpoint);
  await isolated(unrelatedSession, checkpoint, email);
  await isolated(interruptedGuestRecovery, email, true);
  await isolated(orphanedGuest);
  await isolated(waitingLaunch);
  await isolated(multipleTabs);
  await isolated(externalChange);
  await isolated(interrupted);
  await isolated(tutorialIdentity, true);
  await isolated(tutorialIdentity, false);
}

// Reuse the same isolated popup transport for the optional playtest suite.
export { localPopup, openPopup, choose, signOut, miner, ready };
