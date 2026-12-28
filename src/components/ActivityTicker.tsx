import { useEffect, useState } from 'react';
import { countryCodeToFlag } from '../game/countries';
import { formatDistance, formatRelativeTime } from '../game/format';
import type { ActivityEvent } from '../services/community';

interface ActivityTickerProps {
  events: ActivityEvent[];
  nowMs: number;
}

const ROTATION_INTERVAL_MS = 6_000;

export function ActivityTicker({ events, nowMs }: ActivityTickerProps) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (events.length <= 1) {
      setIndex(0);
      return;
    }
    const id = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % events.length);
    }, ROTATION_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [events.length]);

  const safeIndex = events.length > 0 ? index % events.length : 0;
  const active = events[safeIndex] ?? null;

  return (
    <div
      className="border border-neutral-300 bg-white px-3 py-2 text-xs flex items-center justify-between gap-2 min-h-[36px]"
      aria-live="polite"
    >
      {active ? (
        <>
          <div className="truncate text-neutral-800">
            {active.countryCode ? `${countryCodeToFlag(active.countryCode)} ` : ''}
            <span className="font-semibold">{active.displayName}</span> dug{' '}
            <span className="font-semibold tabular-nums">
              {formatDistance(active.deltaMeters)}
            </span>{' '}
            <span className="text-neutral-500">
              · {formatRelativeTime(active.createdAt, nowMs)}
            </span>
          </div>
          {events.length > 1 && (
            <span className="text-[10px] text-neutral-400 shrink-0 tabular-nums">
              {safeIndex + 1}/{events.length}
            </span>
          )}
        </>
      ) : (
        <span className="text-neutral-500 truncate">
          No recent digs yet — sync your first contribution!
        </span>
      )}
    </div>
  );
}
