import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { Sleeper } from './Sleeper';
import { formatDistance, formatDuration, formatOre } from '../game/format';
import type { OfflineSummary } from '../game/types';

interface WelcomeBackBannerProps {
  summary: OfflineSummary | null;
  onDismiss: () => void;
}

export function WelcomeBackBanner({ summary, onDismiss }: WelcomeBackBannerProps) {
  const [waking, setWaking] = useState(false);
  const finish = useCallback(() => setWaking(false), []);
  if (!summary) return waking ? createPortal(<Sleeper onAwake={finish} />, document.body) : null;
  return (
    <section
      role="status"
      className="border-2 border-neutral-800 bg-neutral-50 p-4 space-y-2.5 text-xs"
    >
      <Sleeper />
      <div className="space-y-0.5">
        <h2 className="text-sm font-bold">Welcome back!</h2>
        <p className="text-neutral-600">
          You were away for {formatDuration(summary.timeAwaySeconds)}.
        </p>
      </div>

      <div className="bg-white border border-neutral-200 p-2.5 space-y-1 font-semibold tabular-nums">
        <div>+{formatOre(summary.oreEarned)} personal ore</div>
        <div>~{formatDistance(summary.estimatedMeters)} estimated pending contribution</div>
      </div>

      <div className="text-neutral-600 space-y-0.5">
        <div>
          Your Auto-Rig Drone worked for {formatDuration(summary.effectiveDurationSeconds)}.
        </div>
        {summary.capReached && (
          <div className="font-semibold text-neutral-800">
            Offline capacity reached ({summary.maxOfflineHours}h max).
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => {
          onDismiss();
          setWaking(true);
        }}
        className="px-3 py-1.5 bg-neutral-900 text-white font-bold uppercase tracking-wider text-xs touch-manipulation cursor-pointer hover:bg-neutral-700"
      >
        Dismiss
      </button>
    </section>
  );
}
