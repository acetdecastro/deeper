import { useEffect, useRef, useState, type RefObject } from 'react';
import { onIdTokenChanged, signOut, type User } from 'firebase/auth';
import { auth } from '../firebase';
import { useGameStore, hasGuestProgress } from '../stores/gameStore';
import type { ActiveTabController } from './ownership';
import { accountError, ensureGuest, exclusive, openGoogle, vacant, type Account } from './account';

const cannotSave = 'Couldn’t verify your save. Check site storage, then try again.';
const unavailable = 'Check your connection and try again.';
const state = useGameStore.getState;

function emptyGuest() {
  const s = state();
  return s.profileLoaded && !s.profileLoading && !s.profileError && !hasGuestProgress(s);
}

export function useAccount(
  start: () => void,
  owner?: RefObject<ActiveTabController | null>,
  recoverUid?: string,
): Account {
  const [retry, setRetry] = useState(false);
  const [ready, setReady] = useState(false);
  const [linked, setLinked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [collision, setCollision] = useState(false);
  const pending = useRef(false);
  const leaving = useRef(false);
  const active = useGameStore((s) => !!owner && s.hydrated && !s.isSecondaryTab);

  function update(user: User | null) {
    setLinked(!recoverUid && !!user && !user.isAnonymous);
    setReady(!!user || !owner || !!recoverUid);
  }

  useEffect(
    () =>
      onIdTokenChanged(auth, (user) => {
        const s = state();
        if (
          owner &&
          !leaving.current &&
          s.hydrated &&
          ((s.playerUid && s.playerUid !== user?.uid) ||
            (!s.playerUid && user && !user.isAnonymous))
        ) {
          setCollision(false);
          owner.current?.sessionChanged();
          return;
        }
        if (user && active && !s.isSecondaryTab && !s.playerUid && user.isAnonymous) {
          setRetry(false);
          setMessage('');
          s.setPlayerUid(user.uid);
          state().saveGame();
        }
        update(user);
      }),
    [owner, active, recoverUid],
  );

  useEffect(() => {
    if (!active) return;
    let live = true;
    const connect = () => {
      if (auth.currentUser || state().playerUid || state().isSecondaryTab) return;
      void ensureGuest().then(
        () => {
          if (live) setMessage('');
        },
        () => {
          if (live) {
            setMessage('Check your connection and try again. You can keep playing.');
            setRetry(true);
          }
        },
      );
    };
    if (!retry) connect();
    const online = () => setRetry(false);
    window.addEventListener('online', online);
    return () => {
      live = false;
      window.removeEventListener('online', online);
    };
  }, [active, retry]);

  function run(label: string, action: () => Promise<void>) {
    if (pending.current || !ready || (owner && !active && !recoverUid)) return;
    pending.current = true;
    setBusy(true);
    setCollision(false);
    setMessage(label);
    void action()
      .catch((error: unknown) => {
        const feedback = accountError(error);
        if (recoverUid && (error as { code?: string })?.code === 'auth/login-blocked') {
          setMessage('Choose the original Google account for this save.');
          return;
        }
        if (
          feedback === 'collision' &&
          owner &&
          auth.currentUser?.isAnonymous &&
          !state().isSecondaryTab
        ) {
          setMessage('');
          setCollision(true);
        } else
          setMessage(feedback === 'collision' ? 'Use your original Google sign-in.' : feedback);
      })
      .finally(() => {
        update(auth.currentUser);
        pending.current = false;
        setBusy(false);
      });
  }

  function google() {
    if (
      recoverUid &&
      auth.currentUser &&
      auth.currentUser.uid !== recoverUid &&
      !window.confirm(
        'Replace this session with the original miner for this save? Progress will stay separate.',
      )
    )
      return;
    run(owner && !recoverUid ? 'Linking Google…' : 'Signing in…', async () => {
      if (recoverUid) {
        if (auth.currentUser?.uid !== recoverUid) await openGoogle(undefined, recoverUid);
        start();
        return;
      }
      const previous = auth.currentUser;
      if (!owner) {
        if (!previous || previous.isAnonymous) await openGoogle();
        setMessage('');
        start();
        return;
      }
      if (
        !previous ||
        !previous.isAnonymous ||
        previous.uid !== state().playerUid ||
        !owner.current?.canChange()
      ) {
        setMessage(unavailable);
        return;
      }
      const user = await owner.current.link(() => openGoogle(previous));
      // linkWithPopup refreshes the existing User, often without a UID
      // notification. Keep the live simulation, receipt and profile intact.
      if (user.uid !== state().playerUid || user.isAnonymous) throw new Error();
      update(user);
      setMessage('Google account linked.');
    });
  }

  function leave(switching: boolean) {
    run('Signing out…', async () => {
      const user = auth.currentUser;
      const ok = await exclusive(async (granted) => {
        if (
          !(await granted) ||
          !user ||
          user !== auth.currentUser ||
          switching !== user.isAnonymous ||
          (switching && !emptyGuest())
        )
          return false;
        const logout = async () => {
          if (auth.currentUser !== user) throw new Error();
          leaving.current = true;
          try {
            await signOut(auth);
          } finally {
            leaving.current = false;
          }
        };
        if (owner) return owner.current?.disconnect(user.uid, logout);
        if (!vacant()) return false;
        await logout();
        return true;
      });
      if (ok) window.location.reload();
      else setMessage(cannotSave);
    });
  }

  return {
    linked,
    ready: ready && (!owner || active || !!recoverUid),
    busy,
    message,
    collision,
    canSwitch: collision && emptyGuest(),
    retryGuest:
      active && retry
        ? () => {
            setMessage('Reconnecting…');
            setRetry(false);
          }
        : undefined,
    google,
    signOut: () => leave(false),
    keepGuest: () => setCollision(false),
    switchMiner: () => leave(true),
  };
}
