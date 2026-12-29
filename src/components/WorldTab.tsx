import { AccountAction, AccountMessage } from './AccountAction';
import type { Account } from '../services/account';
import { PanelToggle } from './PanelToggle';
import { Icon } from './Icon';
import { EARTH_TOTAL_DEPTH_METERS } from '../game/config';
import { COUNTRY_OPTIONS, countryCodeToFlag } from '../game/countries';
import {
  formatContributionPercent,
  formatDistance,
  formatEarthCompletionPercent,
  formatRelativeTime,
} from '../game/format';
import type { LayerStatus } from '../game/types';
import type { ActivityEvent, LeaderboardEntry, MinerProfile } from '../services/community';

interface WorldTabProps {
  account: Account;
  feedbackUrl?: string | null;
  onHowToPlay: () => void;
  sync: React.ReactNode;
  layer: LayerStatus;
  totalUniqueDiggers: number;
  totalContributedMeters: number;
  leaderboard: LeaderboardEntry[];
  recentActivity: ActivityEvent[];
  leaderboardUpdatedAt: string | null;
  activityUpdatedAt: string | null;
  communityLoading: boolean;
  communityError: string | null;
  profile: MinerProfile | null;
  profileLoading: boolean;
  profileError: string | null;
  rerollCooldownUntil: number;
  nowMs: number;
  onRefreshCommunity: () => void;
  onRerollCallsign: () => void;
  onChangeCountry: (countryCode: string | null) => void;
}

function feedbackLink(value?: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function WorldTab({
  account,
  feedbackUrl,
  onHowToPlay,
  sync,
  layer,
  totalUniqueDiggers,
  totalContributedMeters,
  leaderboard,
  recentActivity,
  leaderboardUpdatedAt,
  activityUpdatedAt,
  communityLoading,
  communityError,
  profile,
  profileLoading,
  profileError,
  rerollCooldownUntil,
  nowMs,
  onRefreshCommunity,
  onRerollCallsign,
  onChangeCountry,
}: WorldTabProps) {
  const feedback = feedbackLink(feedbackUrl);
  const confirmedPersonalMeters = Math.max(totalContributedMeters, profile?.totalMeters ?? 0);
  const personalShare = formatContributionPercent(
    confirmedPersonalMeters,
    layer.clampedDepthMeters,
  );
  const earthCompletion = formatEarthCompletionPercent(layer.clampedDepthMeters);
  const rerollCooldownSec = Math.max(0, Math.ceil((rerollCooldownUntil - nowMs) / 1000));
  const currentFlag = countryCodeToFlag(profile?.countryCode);
  const lastUpdatedIso = activityUpdatedAt ?? leaderboardUpdatedAt;

  return (
    <aside className="world panel" aria-label="World">
      <div className="world-scroll">
        {/* Global Excavation Summary */}
        <section className="border border-neutral-300 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-neutral-200 pb-2">
            <div>
              <h2 className="text-base font-bold tracking-wider">World</h2>
              <p className="text-[11px] text-neutral-500">
                {lastUpdatedIso
                  ? `Updated ${formatRelativeTime(lastUpdatedIso, nowMs)}`
                  : 'Shared Global Excavation'}
              </p>
            </div>
            <button
              type="button"
              onClick={onRefreshCommunity}
              disabled={communityLoading}
              className="steel"
            >
              {communityLoading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>

          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-neutral-50 border border-neutral-200 p-2.5">
              <dt className="text-[10px] uppercase text-neutral-500">Global Depth</dt>
              <dd className="text-base font-bold tabular-nums">
                {formatDistance(layer.clampedDepthMeters)}
              </dd>
              <div className="text-[11px] text-neutral-500 tabular-nums">
                {earthCompletion} of {formatDistance(EARTH_TOTAL_DEPTH_METERS)}
              </div>
            </div>

            <div className="bg-neutral-50 border border-neutral-200 p-2.5">
              <dt className="text-[10px] uppercase text-neutral-500">Unique Diggers</dt>
              <dd className="text-base font-bold tabular-nums">
                {totalUniqueDiggers.toLocaleString()}
              </dd>
              <div className="text-[11px] text-neutral-500">
                Layer: {layer.name} ({layer.resistance}x)
              </div>
            </div>

            <div className="bg-neutral-50 border border-neutral-200 p-2.5">
              <dt className="text-[10px] uppercase text-neutral-500">Your Confirmed Depth</dt>
              <dd className="text-sm font-bold tabular-nums">
                {formatDistance(confirmedPersonalMeters)}
              </dd>
            </div>

            <div className="bg-neutral-50 border border-neutral-200 p-2.5">
              <dt className="text-[10px] uppercase text-neutral-500">Your Global Share</dt>
              <dd className="text-sm font-bold tabular-nums">{personalShare}</dd>
            </div>
          </dl>

          {sync}
          {communityError && (
            <p className="text-xs text-amber-900 bg-amber-50 border border-amber-300 p-2">
              {communityError}
            </p>
          )}
        </section>

        {/* Top 10 Leaderboard */}
        <section className="border border-neutral-300 bg-white p-4 space-y-2.5">
          <div className="panel-title">
            <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-600">
              <Icon name="trophy" /> Top diggers
            </h2>
            <span className="text-[10px] text-neutral-500">Cached up to 15m</span>
            <PanelToggle label="World" />
          </div>

          {leaderboard.length === 0 ? (
            <p className="text-xs text-neutral-500 py-2">
              {communityLoading ? 'Loading leaderboard...' : 'No confirmed contributions yet.'}
            </p>
          ) : (
            <ol className="divide-y divide-neutral-200 text-xs">
              {leaderboard.map((entry, idx) => {
                const isSelf = profile !== null && entry.publicPlayerId === profile.publicPlayerId;
                const flag = countryCodeToFlag(entry.countryCode);
                return (
                  <li
                    key={entry.publicPlayerId}
                    className={`score-row flex items-center justify-between gap-1 ${
                      isSelf ? 'self current-player' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="rank">
                        {idx < 3 && <Icon name={(['rank-1', 'rank-2', 'rank-3'] as const)[idx]} />}
                        <span className={idx < 3 ? 'sr-only' : ''}>#{idx + 1}</span>
                      </span>
                      <span className="avatar" aria-hidden="true" />
                      <span className="player-name">
                        {flag ? `${flag} ` : ''}
                        {entry.displayName}
                      </span>
                      {isSelf && <b className="you">You</b>}
                    </div>
                    <span className="tabular-nums shrink-0 text-neutral-800">
                      {formatDistance(entry.totalMeters)}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        {/* Latest 10 Contributions */}
        <section className="border border-neutral-300 bg-white p-4 space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-600 border-b border-neutral-200 pb-1.5">
            Recent activity
          </h2>

          {recentActivity.length === 0 ? (
            <p className="text-xs text-neutral-500 py-2">No recent contributions yet.</p>
          ) : (
            <ul className="divide-y divide-neutral-200 text-xs">
              {recentActivity.map((ev) => {
                const flag = countryCodeToFlag(ev.countryCode);
                return (
                  <li key={ev.eventId} className="flex items-center justify-between gap-1">
                    <Icon name="recent-activity" size={16} />
                    <span className="player-name">
                      {flag ? `${flag} ` : ''}
                      <span className="font-semibold">{ev.displayName}</span> dug{' '}
                      <span className="font-semibold tabular-nums">
                        {formatDistance(ev.deltaMeters)}
                      </span>
                    </span>
                    <span className="text-[11px] text-neutral-500 shrink-0 tabular-nums">
                      {formatRelativeTime(ev.createdAt, nowMs)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Miner Profile & Identity Controls */}
        <section className="card current-player miner-profile space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-600 border-b border-neutral-200 pb-1.5">
            <span className="avatar" aria-hidden="true" />
            Miner Profile
          </h2>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 wrap-anywhere">
              <div className="account-status">{account.linked ? 'Google connected' : 'Guest'}</div>
              <div className="text-sm font-bold">
                {profile
                  ? `${currentFlag ? `${currentFlag} ` : ''}${profile.displayName}`
                  : 'New Miner'}
              </div>
            </div>

            <div className="text-right">
              <div className="text-neutral-500 text-xs">Confirmed</div>
              {formatDistance(confirmedPersonalMeters)}
            </div>
          </div>

          <div className="account-controls">
            <p>
              Your miner profile and confirmed contributions follow your Google account. Ore and
              upgrades stay on this device.
            </p>
            <AccountAction account={account} />
            <AccountMessage account={account} />
          </div>

          <button
            type="button"
            onClick={onRerollCallsign}
            disabled={account.busy || profileLoading || rerollCooldownSec > 0}
            className="steel w-full reroll"
          >
            {rerollCooldownSec > 0 ? `Reroll (${rerollCooldownSec}s)` : 'Reroll Callsign'}
          </button>

          <div className="space-y-1 text-xs">
            <label htmlFor="country-select" className="block text-neutral-500">
              Optional Country Flag
            </label>
            <select
              id="country-select"
              value={profile?.countryCode ?? ''}
              disabled={account.busy || profileLoading}
              onChange={(e) => {
                const val = e.target.value;
                onChangeCountry(val === '' ? null : val);
              }}
              className="w-full border border-neutral-300 bg-neutral-50 px-2.5 py-2 text-xs text-neutral-900 disabled:opacity-50"
            >
              <option value="">None (No flag)</option>
              {COUNTRY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {countryCodeToFlag(c.code)} {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>

          <button className="steel w-full how-to-play" type="button" onClick={onHowToPlay}>
            How to Play
          </button>
          {feedback && (
            <a
              href={feedback}
              className="steel w-full send-feedback"
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
            >
              Give Feedback
            </a>
          )}
          {profileError && (
            <p className="text-xs text-amber-900 bg-amber-50 border border-amber-300 p-2">
              {profileError}
            </p>
          )}

          <p className="text-[11px] text-neutral-500 leading-relaxed">
            Your callsign and selected flag are public on the leaderboard and activity feed.
          </p>
        </section>
      </div>
    </aside>
  );
}
