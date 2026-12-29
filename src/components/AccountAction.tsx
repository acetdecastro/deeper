import { useLayoutEffect, useRef, useState } from 'react';
import type { Account } from '../services/account';
import './account.css';

function Confirmation({
  account,
  dismiss,
  proceed,
}: {
  account: Account;
  dismiss: () => void;
  proceed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { collision, confirmDiscard } = account;
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      className="modal account-confirm"
      ref={dialog}
      aria-labelledby="account-title"
      aria-describedby="account-detail"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <h2 id="account-title">
        {confirmDiscard ? 'LEAVE GUEST MINER?' : collision ? 'Miner already exists' : 'Sign out?'}
      </h2>
      <p id="account-detail">
        {confirmDiscard
          ? 'Your guest progress, Ore, equipment and unsynced contributions will be lost. They cannot be merged with your existing Google miner. This action cannot be undone.'
          : collision
            ? 'This Google account already has a miner. Progress cannot be combined. Sign in again on the launch screen to continue with your existing miner.'
            : 'This disconnects Google on this device. Sign back in with the same account here to resume your local ore and upgrades.'}
      </p>
      <button type="button" className="steel" onClick={dismiss}>
        {collision && !confirmDiscard ? 'Keep playing as guest' : 'Cancel'}
      </button>
      <button
        type="button"
        className="steel"
        disabled={account.busy || !account.ready}
        onClick={proceed}
      >
        {confirmDiscard
          ? 'Discard guest progress and continue'
          : collision
            ? 'Sign in to existing miner'
            : 'Sign out'}
      </button>
    </dialog>
  );
}

export function AccountAction({ account, disabled }: { account: Account; disabled?: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const locked = disabled || !account.ready || account.busy;
  return (
    <>
      {account.retryGuest ? (
        <button type="button" className="steel" onClick={account.retryGuest}>
          Retry connection
        </button>
      ) : account.linked ? (
        <button
          type="button"
          className="steel account-signout"
          disabled={locked}
          aria-haspopup="dialog"
          onClick={() => setConfirm(true)}
        >
          Sign out
        </button>
      ) : (
        <button
          type="button"
          className="google-signin"
          disabled={locked}
          onClick={account.google}
          onKeyDown={(e) => {
            if (e.repeat) e.preventDefault();
          }}
        >
          <img alt="" width="20" height="20" src="/assets/google/g.png" />
          Sign in with Google
        </button>
      )}
      {(account.collision || (confirm && account.linked)) && (
        <Confirmation
          key={account.confirmDiscard ? 'discard' : 'initial'}
          account={account}
          dismiss={account.collision ? account.keepGuest : () => setConfirm(false)}
          proceed={() => {
            setConfirm(false);
            if (account.collision) account.switchMiner();
            else account.signOut();
          }}
        />
      )}
    </>
  );
}

export function AccountMessage({ account }: { account: Account }) {
  return (
    <span role="status" className="account-message">
      {account.message || (account.busy ? 'Signing in…' : '')}
    </span>
  );
}
