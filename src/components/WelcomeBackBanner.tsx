import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Sleeper } from './Sleeper';
import { Icon } from './Icon';
import { formatDistance, formatDuration, formatOre } from '../game/format';
import type { OfflineSummary } from '../game/types';

interface WelcomeBackBannerProps {
  saveError: string | null;
  summary: OfflineSummary | null;
  onDismiss: () => void;
}

export function WelcomeBackBanner({ summary, onDismiss, saveError }: WelcomeBackBannerProps) {
  const [waking, setWaking] = useState(false);
  const finish = useCallback(() => setWaking(false), []);
  const dialog = useRef<HTMLDialogElement>(null);
  const dismiss = () => {
    dialog.current?.close();
    onDismiss();
    setWaking(true);
  };
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    return () => node.close();
  }, [summary]);
  if (!summary) return waking ? createPortal(<Sleeper onAwake={finish} />, document.body) : null;
  return (
    <dialog ref={dialog} className="modal" aria-labelledby="welcome" onCancel={dismiss}>
      <h2 id="welcome">Welcome back!</h2>
      <Sleeper />
      <p>You were away for {formatDuration(summary.timeAwaySeconds)}.</p>
      <strong>
        <Icon name="ore" size={32} /> +{formatOre(summary.oreEarned)} ore
      </strong>
      <p>~{formatDistance(summary.estimatedMeters)} pending contribution</p>
      <p>
        Auto-Rig ran for {formatDuration(summary.effectiveDurationSeconds)}.
        {summary.capReached && ` Offline capacity reached (${summary.maxOfflineHours}h max).`}
      </p>
      {saveError && (
        <p role="alert" className="save-error">
          {saveError}
        </p>
      )}
      <button type="button" onClick={dismiss} className="gold">
        Dismiss
      </button>
    </dialog>
  );
}
