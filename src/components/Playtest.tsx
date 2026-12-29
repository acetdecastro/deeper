import { useLayoutEffect, useRef } from 'react';
import '../playtest.css';

const messages = {
  boundary: [
    'THE CORE AWAITS',
    "Together, you've reached the edge of Earth's Core. The next chapter is coming soon.",
  ],
  changed: [
    'NEW EXPEDITION',
    'Reload to check the current expedition and enter with the right save.',
  ],
  disclosure: [
    'EARLY ACCESS',
    "You're playing an early version of DEEPER. Expect occasional bugs and balance changes. Progress may reset before the official launch.",
  ],
  checking: ['CHECKING ENTRY', 'Checking for an open mining spot…'],
  full: [
    'THE MINE IS FULL!',
    "We're running a limited early access playtest. Please try again in a moment.",
  ],
  offline: ['YOU’RE OFFLINE', 'Reconnect to the internet to check for an open mining spot.'],
  deleted: [
    'GUEST SESSION ENDED',
    'This guest account no longer exists. Return to the launch screen and choose START DIGGING to create a fresh guest.',
  ],
  auth: ['MINER SIGN-IN FAILED', 'We couldn’t verify your miner. Try connecting again.'],
  busy: ['MINER ALREADY ACTIVE', 'Close the game on your other device, then try again.'],
  unavailable: ['MINE UNAVAILABLE', 'We couldn’t reach the mine. Please try again in a moment.'],
  expired: ['SESSION ENDED', 'Your mining spot expired. Try again to rejoin the mine.'],
};

export function PlaytestNotice({
  status,
  maxPlayers,
  onRetry,
  saveFailed,
  feedbackUrl,
}: {
  status: keyof typeof messages;
  maxPlayers: number;
  onRetry: () => void;
  saveFailed?: boolean;
  feedbackUrl?: string | null;
}) {
  const [title, description] = messages[status];
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    // Keep a held DIG key from confirming entry or triggering retries.
    dialog.current!.querySelector('h2')!.focus();
  }, [status]);

  return (
    <dialog
      ref={dialog}
      className="playtest-notice shell"
      data-status={status}
      aria-labelledby="playtest-title"
      aria-describedby="playtest-description"
      closedby="none"
      onCancel={(event) => event.preventDefault()}
      onClose={({ currentTarget }) => {
        if (currentTarget.isConnected && !currentTarget.open) currentTarget.showModal();
      }}
    >
      <img
        className="playtest-logo"
        src="/assets/deeper/ui/logo.png"
        width="145"
        height="38"
        alt="DEEPER"
      />
      <div className="modal">
        <h2 id="playtest-title" tabIndex={-1}>
          {title}
        </h2>
        <div id="playtest-description" aria-live="polite" aria-atomic="true">
          {status === 'full' && <p>All {maxPlayers} mining spots are currently occupied.</p>}
          <p>{description}</p>
          {status === 'full' && (
            <p className="playtest-count">
              <img
                src="/assets/deeper/ui/deeper-ui-diggers-24-v02.png"
                alt=""
                width="24"
                height="24"
              />
              {maxPlayers} / {maxPlayers} miners underground
            </p>
          )}
        </div>
        {saveFailed && (
          <p role="alert">Save issue. Keep this tab open until your progress is saved.</p>
        )}
        {status !== 'checking' && status !== 'boundary' && (
          <button type="button" className="gold" onClick={onRetry}>
            {status === 'deleted'
              ? 'RETURN TO START'
              : status === 'disclosure'
                ? 'CONTINUE'
                : status === 'changed'
                  ? 'RELOAD'
                  : 'TRY AGAIN'}
          </button>
        )}
        {feedbackUrl && (status === 'disclosure' || status === 'boundary') && (
          <a
            className="steel send-feedback"
            target="_blank"
            rel="noopener noreferrer"
            href={feedbackUrl}
          >
            Give Feedback
          </a>
        )}
      </div>
    </dialog>
  );
}

export function EarlyAccess() {
  return <span className="early-access">EARLY ACCESS</span>;
}
