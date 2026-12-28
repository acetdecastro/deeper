import { useLayoutEffect, useRef } from 'react';

export function TabNotice({
  saveError,
  onTakeOver,
}: {
  saveError: string | null;
  onTakeOver: () => void;
}) {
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
        Active in another tab
      </h2>
      <p role="alert" id="tab-description">
        Simulation and saving are paused in this tab to prevent duplicate earnings or contributions.
      </p>
      {saveError && (
        <p role="alert" className="save-error">
          {saveError}
        </p>
      )}
      <button type="button" onClick={onTakeOver} className="gold">
        Take Over Here
      </button>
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
