import {
  beforeAuthStateChanged,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  linkWithPopup,
  signInAnonymously,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import { auth } from '../firebase';
import { useGameStore, type AuthContext } from '../stores/gameStore';
import { fetchProfile } from './community';
import { loadGameSave, SAVE_STORAGE_KEY } from './persistence';
import { hasSaveSignal, signedOut } from '../startup';

export interface Account {
  linked: boolean;
  ready: boolean;
  busy: boolean;
  message: string;
  collision: boolean;
  confirmDiscard: boolean;
  google: () => void;
  retryGuest?: () => void;
  signOut: () => void;
  keepGuest: () => void;
  switchMiner: () => void;
}

export function accountError(error: unknown) {
  switch ((error as { code?: string })?.code) {
    case 'auth/cancelled-popup-request':
    case 'auth/popup-closed-by-user':
      return 'Sign-in cancelled. You can keep playing as a guest.';
    case 'auth/popup-blocked':
      return 'Your browser blocked sign-in. Allow pop-ups and try again.';
    case 'auth/network-request-failed':
      return 'Check your connection and try signing in again.';
    case 'auth/credential-already-in-use':
    case 'auth/account-exists-with-different-credential':
    case 'auth/email-already-in-use':
      return 'collision';
    case 'auth/provider-already-linked':
      return 'This miner is already linked. Reload to refresh your session.';
    case 'auth/user-token-expired':
    case 'auth/invalid-user-token':
    case 'auth/requires-recent-login':
      return 'Session expired. Reload and sign in again.';
    case 'auth/web-storage-unsupported':
    case 'auth/operation-not-supported-in-this-environment':
      return 'Open DEEPER in Safari or Chrome with site storage enabled.';
    case 'guest-profile':
      return 'Guest protected. Retry or link from World → Miner Profile.';
    case 'auth/login-blocked':
      return 'Another tab changed your session. Reload before signing in.';
    default:
      return 'Google Sign-In is unavailable right now. Try again later.';
  }
}

const changed = () => Object.assign(new Error('Session changed'), { code: 'auth/login-blocked' });

// Request a non-queued lock alongside the user gesture, never await it before
// opening a popup. Firebase middleware checks the grant before installing a
// new UID. A losing popup cannot replace the winning tab's session.
export function exclusive<T>(action: (granted: Promise<boolean>) => Promise<T>) {
  let decide!: (granted: boolean) => void;
  let release!: () => void;
  const granted = new Promise<boolean>((resolve) => {
    decide = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Chromium can reject the request before dispatching its callback during
  // window.open on a repeat popup. Retry that API failure once. A null grant
  // is real contention and must always lose, with no retry or queued wait.
  const request = () =>
    navigator.locks.request('deeper:identity', { ifAvailable: true }, (lock) => {
      decide(!!lock);
      if (lock) return held;
    });
  void request()
    .catch(request)
    .catch(() => decide(false));
  return action(granted).finally(release);
}

export function vacant() {
  return (
    !localStorage.getItem('deeper:active_tab') && (!hasSaveSignal(localStorage) || signedOut())
  );
}

export async function openGoogle(guest?: User, recoverUid?: string) {
  const previous = auth.currentUser;
  if (guest && (guest !== previous || !guest.isAnonymous)) throw changed();
  if (!guest && !recoverUid && !vacant()) throw changed();
  const marker = !guest && !recoverUid ? localStorage.getItem(SAVE_STORAGE_KEY) : null;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  if (guest) {
    // Linking only mutates the current User. The caller holds the game
    // lock across this operation. Never authorize a replacement identity.
    const result = await linkWithPopup(guest, provider, browserPopupRedirectResolver);
    if (guest !== auth.currentUser || result.user.uid !== guest.uid) throw changed();
    return result.user;
  }
  return exclusive(async (granted) => {
    let protectGuest = false;
    const unsubscribe = beforeAuthStateChanged(auth, async (next) => {
      if (!next) return;
      if (!(await granted) || auth.currentUser !== previous) throw changed();
      // A cleared game save can coexist with a persisted guest session.
      // Never strand a server profile, even when no local economy remains.
      if (previous?.isAnonymous && next.uid !== previous.uid) {
        protectGuest = true;
        if (await fetchProfile(await previous.getIdToken())) throw changed();
        protectGuest = false;
        if (auth.currentUser !== previous) throw changed();
      }
      if (!recoverUid) {
        if (!vacant() || marker !== localStorage.getItem(SAVE_STORAGE_KEY)) throw changed();
        return;
      }
      const saved = loadGameSave();
      if (
        next.uid !== recoverUid ||
        saved.status !== 'ok' ||
        (saved.state.playerUid || saved.state.unresolvedSubmission?.playerUid) !== recoverUid ||
        localStorage.getItem('deeper:active_tab')
      )
        throw changed();
    });
    try {
      const result = await signInWithPopup(auth, provider, browserPopupRedirectResolver);
      if (auth.currentUser !== result.user || !(await granted)) throw changed();
      return result.user;
    } catch (error) {
      if (protectGuest) throw { code: 'guest-profile' };
      throw error;
    } finally {
      unsubscribe();
    }
  });
}

let signup: Promise<User> | undefined;
export function ensureGuest() {
  return (signup ??= exclusive(async (granted) => {
    if (!(await granted)) throw changed();
    await auth.authStateReady();
    if (auth.currentUser) return auth.currentUser;
    const allowed = () => {
      const s = useGameStore.getState();
      return s.hydrated && !s.isSecondaryTab && !s.playerUid && !s.unresolvedSubmission?.playerUid;
    };
    if (!allowed()) throw changed();
    const unsubscribe = beforeAuthStateChanged(auth, (user) => {
      if (user && (!user.isAnonymous || auth.currentUser || !allowed())) throw changed();
    });
    try {
      return (await signInAnonymously(auth)).user;
    } finally {
      unsubscribe();
    }
  }).finally(() => {
    signup = undefined;
  }));
}

export async function getAuthContext(
  forceRefresh = false,
  signal?: AbortSignal,
): Promise<AuthContext> {
  signal?.throwIfAborted();
  const user = auth.currentUser ?? (await ensureGuest());
  const verify = () => {
    signal?.throwIfAborted();
    const s = useGameStore.getState();
    if (user !== auth.currentUser || !s.hydrated || s.isSecondaryTab || user.uid !== s.playerUid)
      throw changed();
  };
  verify();
  const idToken = await user.getIdToken(forceRefresh);
  verify();
  return { uid: user.uid, idToken };
}
