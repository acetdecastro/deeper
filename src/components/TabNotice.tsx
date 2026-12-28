import { useLayoutEffect, useRef } from 'react';
import type { TabStatus } from '../services/ownership';

const notices = {
  legacy: [
    'Older save found',
    'Check older tabs for save errors and let sync finish. Close them before continuing. Only saved progress can be loaded. If none are open, continue now.',
    'Load saved progress',
  ],
  legacySaved: [
    'Save updated',
    'Check older tabs for save errors and let sync finish. Close them before loading the latest save. Do not take over there.',
    'Load saved progress',
  ],
  conflict: [
    'Older tab detected',
    'Keep this tab open. Close older tabs first. Continuing keeps progress from this tab and replaces conflicting changes from older tabs.',
    'Keep this progress',
  ],
  unreadable: ['Save unavailable', 'Play is paused to protect your previous save.', 'Retry'],
  secondary: [
    'Active in another tab',
    'Simulation and saving are paused here. If the other tab closed unexpectedly, only saved progress can be recovered.',
    'Take Over Here',
  ],
  waiting: [
    'Waiting for the other tab',
    'Return to the other tab to resume it or retry saving. Closing it may lose unsaved progress.',
    null,
  ],
  saving: [
    'Finishing transfer',
    'Keep this tab open. If sync stalls, pending progress will be saved for retry.',
    null,
  ],
  failed: [
    'Transfer paused',
    'Keep this tab open or unsaved progress will be lost. Free storage or enable local saves, then retry.',
    'Retry save',
  ],
  unavailable: [
    'Cannot secure this tab',
    'Open the game in a secure browser with Web Locks enabled to protect your save.',
    'Retry',
  ],
};

export function TabNotice({
  status,
  saveError,
  onTakeOver,
}: {
  status: TabStatus;
  saveError: string | null;
  onTakeOver: () => void;
}) {
  const [title, description, action] = notices[status];
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    // Releasing a Space hold must never activate takeover.
    node.querySelector('h2')!.focus();
    return () => node.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="modal tab-notice"
      closedby="none"
      onClose={({ currentTarget }) => {
        // Older browsers can send a non-cancelable close on repeated Escape.
        if (currentTarget.isConnected && !currentTarget.open) currentTarget.showModal();
      }}
      aria-labelledby="tab-title"
      aria-describedby="tab-description"
      onCancel={(event) => event.preventDefault()}
    >
      <h2 id="tab-title" tabIndex={-1}>
        {title}
      </h2>
      <p role="alert" id="tab-description">
        {description}
      </p>
      {saveError && (
        <p role="alert" className="save-error">
          {saveError}
        </p>
      )}
      {action && (
        <button type="button" onClick={onTakeOver} className="gold">
          {action}
        </button>
      )}
    </dialog>
  );
}

export function SaveWarning({ message }: { message: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <span className="sr-only" role="alert">
        {message}
      </span>
      <button
        type="button"
        className="steel save-warning"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        Save issue
      </button>
      <dialog ref={dialog} className="modal" aria-labelledby="save-title">
        <h2 id="save-title">Save issue</h2>
        <p>{message}</p>
        <button type="button" className="steel" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </dialog>
    </>
  );
}
