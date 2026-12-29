// Fault injection only. The browser suite drives the real modular SDK,
// emulator popup, token verification and database over loopback.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { accountError, ensureGuest, getAuthContext, openGoogle } from '../src/services/account';
import { useGameStore } from '../src/stores/gameStore';

type Session = { uid: string; isAnonymous: boolean };
const provider = vi.hoisted(() => ({
  currentUser: null as Session | null,
  authStateReady: vi.fn(async () => {}),
  signIn: vi.fn(),
  signup: vi.fn(),
  link: vi.fn(),
  before: undefined as undefined | ((next: Session) => Promise<void>),
}));

vi.mock('../src/firebase', () => ({ auth: provider }));
vi.mock('firebase/auth', () => ({
  browserPopupRedirectResolver: {},
  GoogleAuthProvider: class {
    setCustomParameters() {}
  },
  beforeAuthStateChanged: (_: unknown, guard: typeof provider.before) => {
    provider.before = guard;
    return () => {
      provider.before = undefined;
    };
  },
  signInWithPopup: provider.signIn,
  signInAnonymously: provider.signup,
  linkWithPopup: provider.link,
}));

const google = { uid: 'returning', isAnonymous: false };
beforeEach(() => {
  provider.currentUser = null;
  vi.stubGlobal('localStorage', { getItem: () => null });
  useGameStore.setState({ ...useGameStore.getInitialState(), hydrated: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each([
  ['popup-blocked', /allow pop-ups/i],
  ['popup-closed-by-user', /cancelled/i],
  ['cancelled-popup-request', /cancelled/i],
  ['unsupported-provider', /unavailable/i],
  ['operation-not-allowed', /unavailable/i],
  ['unauthorized-domain', /unavailable/i],
  ['network-request-failed', /connection/i],
  ['provider-already-linked', /already linked/i],
  ['user-token-expired', /expired/i],
  ['web-storage-unsupported', /storage/i],
  ['operation-not-supported-in-this-environment', /Safari or Chrome/i],
  ['credential-already-in-use', /^collision$/],
  ['account-exists-with-different-credential', /^collision$/],
] as const)('maps auth/%s without disclosing provider details', (key, expected) => {
  const result = accountError({ code: 'auth/' + key, message: 'sensitive', customData: {} });
  expect(result).toMatch(expected);
  expect(result).not.toMatch(/auth\/|sensitive/);
});

it('opens on the calling stack and rejects a late completion after a different session won', async () => {
  const wait = Promise.withResolvers<void>();
  provider.signIn.mockImplementationOnce(async () => {
    await wait.promise;
    await provider.before!(google);
    throw Error('unexpected replacement');
  });
  const attempt = openGoogle();
  expect(provider.signIn).toHaveBeenCalledOnce();
  provider.currentUser = { uid: 'new', isAnonymous: true };
  wait.resolve();
  await expect(attempt).rejects.toMatchObject({ code: 'auth/login-blocked' });
  expect(provider.before).toBeUndefined();
  expect(provider.currentUser.uid).toBe('new');
});

it('will not adopt a different account to recover an owned V2 save', async () => {
  provider.signIn.mockImplementationOnce(async () => {
    await provider.before!(google);
    throw Error('unexpected replacement');
  });
  await expect(openGoogle(undefined, 'original')).rejects.toMatchObject({
    code: 'auth/login-blocked',
  });
});

it('checks the latest save again before a popup may commit', async () => {
  let active = false;
  vi.stubGlobal('localStorage', { getItem: () => (active ? 'new save' : null) });
  provider.signIn.mockImplementationOnce(async () => {
    active = true;
    await provider.before!(google);
    throw Error('unexpected replacement');
  });
  await expect(openGoogle()).rejects.toMatchObject({ code: 'auth/login-blocked' });
  expect(provider.currentUser).toBeNull();
});

it('waits for settled auth, reuses a delayed Google session and coalesces anonymous requests', async () => {
  const wait = Promise.withResolvers<void>();
  provider.authStateReady.mockReturnValueOnce(wait.promise);
  const first = ensureGuest();
  expect(ensureGuest()).toBe(first);
  provider.currentUser = google;
  wait.resolve();
  expect(await first).toBe(google);
  expect(provider.signup).not.toHaveBeenCalled();
});

it('does not fall back to anonymous after loss of a bound session', async () => {
  useGameStore.setState({ playerUid: google.uid });
  await expect(getAuthContext()).rejects.toThrow();
  expect(provider.signup).not.toHaveBeenCalled();
});

it('discards a refreshed credential if authentication changes while waiting', async () => {
  const token = Promise.withResolvers<string>();
  const session = { ...google, getIdToken: vi.fn(() => token.promise) };
  provider.currentUser = session;
  useGameStore.setState({ playerUid: google.uid });
  const context = getAuthContext(true);
  expect(session.getIdToken).toHaveBeenCalledWith(true);
  provider.currentUser = null;
  token.resolve('fixture');
  await expect(context).rejects.toThrow();
});

it('protects a remaining anonymous server profile after the local save was cleared', async () => {
  const previous = { uid: 'original', isAnonymous: true, getIdToken: async () => 'fixture' };
  provider.currentUser = previous;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ exists: true, profile: { totalMeters: 10 } })),
  );
  provider.signIn.mockImplementationOnce(async () => {
    await provider.before!(google);
    throw Error('unexpected replacement');
  });
  await expect(openGoogle()).rejects.toMatchObject({ code: 'guest-profile' });
  expect(provider.currentUser).toBe(previous);
});
