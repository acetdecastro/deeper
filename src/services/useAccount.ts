import { useEffect, useRef, useState, type RefObject } from 'react';
import { onIdTokenChanged, signOut, type User } from 'firebase/auth';
import { auth } from '../firebase';
import { admission, playtestEnabled } from './admission';
import { useGameStore, hasGuestProgress } from '../stores/gameStore';
import { previousLogout, signedOutMarker } from '../startup';
import type { ActiveTabController, RestoreIntent } from './ownership';
import {
  accountError,
  ensureGuest,
  exclusive,
  getAuthContext,
  openGoogle,
  vacant,
  type Account,
} from './account';

const cannotSave = 'Couldn’t verify your save. Check site storage, then try again.';
const unavailable = 'Check your connection and try again.';
const state = useGameStore.getState;

function emptyGuest() {
  const s = state();
  return (
    !!s.playerUid &&
    s.profileUid === s.playerUid &&
    s.profileLoaded &&
    !s.profileLoading &&
    !s.profileError &&
    !hasGuestProgress(s)
  );
}

export function useAccount(
  start: (intent?: RestoreIntent) => void,
  owner?: RefObject<ActiveTabController | null>,
  recoverUid?: string,
): Account & { recoverDeletedGuest: () => void } {
  const [retry, setRetry] = useState(false);
  const [ready, setReady] = useState(false);
  const [linked, setLinked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [collision, setCollision] = useState<{
    guest: User;
    current: () => boolean;
    confirmDiscard: boolean;
  } | null>(null);
  const pending = useRef(false);
  const leaving = useRef(false);
  const active = useGameStore((s) => !!owner && s.hydrated && !s.isSecondaryTab);

  useEffect(() => {
    if (!active) setCollision(null);
  }, [active]);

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
          setCollision(null);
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
    // Admission needs a UID before play. Hydration can render while this
    // same tab still holds the identity lock for a signed-out checkpoint.
    // Await only our own release. Guest creation still takes a nonqueued
    // grant and checks the live user, save and tab again.
    const restoration = playtestEnabled && owner?.current?.restoration();
    if (!retry) {
      if (restoration) {
        void restoration.then(
          () => {
            if (live) connect();
          },
          () => {
            if (live) setRetry(true);
          },
        );
      } else connect();
    }
    const online = () => setRetry(false);
    window.addEventListener('online', online);
    return () => {
      live = false;
      window.removeEventListener('online', online);
    };
  }, [active, retry, owner]);

  function run(label: string, action: () => Promise<void>) {
    if (pending.current || !ready || (owner && !active && !recoverUid)) return;
    const guest = auth.currentUser;
    const grant = owner?.current?.captureGrant();
    const current = () =>
      !!guest?.isAnonymous &&
      auth.currentUser === guest &&
      guest.uid === state().playerUid &&
      !!grant?.();
    pending.current = true;
    setBusy(true);
    setCollision(null);
    setMessage(label);
    void action()
      .catch(async (error: unknown) => {
        const feedback = accountError(error);
        if (recoverUid && (error as { code?: string })?.code === 'auth/login-blocked') {
          setMessage('Choose the original Google account for this save.');
          return;
        }
        if (feedback === 'collision' && guest && current()) {
          if (!hasGuestProgress(state()) && !emptyGuest()) {
            await state().loadProfile(getAuthContext);
            if (!current()) return;
            if (!state().profileLoaded || state().profileError) {
              setMessage('Couldn’t verify your guest. Try signing in again.');
              return;
            }
          }
          setMessage('');
          setCollision({ guest, current, confirmDiscard: false });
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
        const marker = signedOutMarker();
        const popup =
          previousLogout() || !previous || previous.isAnonymous || (marker && !marker.pending);
        // A still-live provider session can resume an interrupted checkpoint.
        // Never issue that permission alongside an in-flight sign-out.
        if (marker?.pending && !popup && !(await exclusive((granted) => granted))) {
          start();
          return;
        }
        const user = popup ? await openGoogle() : previous;
        if (!user) throw new Error();
        setMessage('');
        start(
          marker && {
            revision: marker.revision,
            uid: user.uid,
            action: popup ? 'popup' : 'resume',
          },
        );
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

  function switchMiner() {
    if (!collision || !collision.current()) {
      setCollision(null);
      return;
    }
    if (!collision.confirmDiscard && hasGuestProgress(state())) {
      setCollision({ ...collision, confirmDiscard: true });
      return;
    }
    leave('switch');
  }

  function leave(reason: 'signOut' | 'switch' | 'deleted') {
    const switching = reason === 'switch';
    const deleted = reason === 'deleted';
    const discard = switching && collision?.confirmDiscard;
    run('Signing out…', async () => {
      const user = auth.currentUser;
      const ok = await exclusive(async (granted) => {
        if (
          !(await granted) ||
          !user ||
          user !== auth.currentUser ||
          (switching || deleted) !== user.isAnonymous ||
          (deleted &&
            (!owner ||
              admission.snapshot() !== 'deleted' ||
              state().playerUid !== user.uid ||
              hasGuestProgress(state()))) ||
          (switching && (!collision?.current() || collision.guest !== user))
        )
          return false;
        if (switching && !discard) {
          // The original read can be stale by the time the player confirms.
          await state().loadProfile(getAuthContext);
          if (!collision?.current() || !emptyGuest()) {
            throw { code: 'guest-profile' };
          }
        }
        const logout = async () => {
          if (
            auth.currentUser !== user ||
            ((deleted || switching) &&
              (!user.isAnonymous || (!discard && hasGuestProgress(state()))))
          )
            throw new Error();
          leaving.current = true;
          try {
            await signOut(auth);
          } finally {
            leaving.current = false;
          }
        };
        if (owner) return owner.current?.disconnect(user.uid, logout);
        // A recovered session can also sign out directly on the launch screen.
        // Seal the vacant slot first, invalidating any pending resume requests.
        return navigator.locks.request('deeper:game', { ifAvailable: true }, async (lock) => {
          if (!lock || !vacant()) return false;
          const visibility = state().saveVisibility;
          try {
            await visibility.observe(new AbortController().signal, () => !vacant());
            const saved = visibility.load();
            if (
              !vacant() ||
              (saved.status !== 'missing' && !(saved.status === 'ok' && saved.signedOut))
            )
              return false;
            await visibility.publishMarker('complete');
            if (!vacant()) return false;
            await logout();
            return true;
          } finally {
            visibility.close();
          }
        });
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
    collision: !!collision,
    confirmDiscard: !!collision?.confirmDiscard,
    retryGuest:
      active && retry
        ? () => {
            setMessage('Reconnecting…');
            setRetry(false);
          }
        : undefined,
    google,
    signOut: () => leave('signOut'),
    keepGuest: () => setCollision(null),
    switchMiner,
    // The retired session cannot query a profile. Archive its empty
    // checkpoint through the normal sign-out barrier before deliberate entry.
    recoverDeletedGuest: () => leave('deleted'),
  };
}
