import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInAnonymously, type User } from 'firebase/auth';
import { DigButton } from './components/DigButton';
import { GlobalExcavation } from './components/GlobalExcavation';
import { PersonalStats } from './components/PersonalStats';
import { SyncPanel } from './components/SyncPanel';
import { WelcomeBackBanner } from './components/WelcomeBackBanner';
import { Workshop } from './components/Workshop';
import { auth } from './firebase';
import {
  AUTO_SAVE_INTERVAL_MS,
  FIRST_SYNC_DELAY_MS,
  SIMULATION_TICK_MS,
  WORLD_POLL_INTERVAL_MS,
} from './game/config';
import { getDerivedStats } from './game/economy/upgrades';
import { calculateSyncBatchRawPower } from './game/engine/simulation';
import { getLayerForDepth } from './game/progression/layers';
import {
  createActiveTabController,
  type ActiveTabController,
} from './services/persistence';
import { fetchWorldFromServer } from './services/sync';
import {
  useGameStore,
  type AuthContext,
  type SyncTrigger,
} from './stores/gameStore';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [uiNowMs, setUiNowMs] = useState<number>(() => Date.now());
  const signingInRef = useRef(false);
  const tabControllerRef = useRef<ActiveTabController | null>(null);
  const firstEligibleAtRef = useRef<number | null>(null);
  const offlineReturnSyncPendingRef = useRef(false);

  const ore = useGameStore((s) => s.ore);
  const pendingRawPower = useGameStore((s) => s.pendingRawPower);
  const totalContributedMeters = useGameStore((s) => s.totalContributedMeters);
  const confirmedGlobalDepthMeters = useGameStore(
    (s) => s.confirmedGlobalDepthMeters,
  );
  const drillLevel = useGameStore((s) => s.drillLevel);
  const droneLevel = useGameStore((s) => s.droneLevel);
  const capacitorLevel = useGameStore((s) => s.capacitorLevel);
  const unresolvedSubmission = useGameStore((s) => s.unresolvedSubmission);
  const connectionStatus = useGameStore((s) => s.connectionStatus);
  const syncState = useGameStore((s) => s.syncState);
  const syncMessage = useGameStore((s) => s.syncMessage);
  const saveError = useGameStore((s) => s.saveError);
  const offlineSummary = useGameStore((s) => s.offlineSummary);
  const isSyncing = useGameStore((s) => s.isSyncing);
  const isSecondaryTab = useGameStore((s) => s.isSecondaryTab);
  const hydrated = useGameStore((s) => s.hydrated);
  const firstSessionSyncDone = useGameStore((s) => s.firstSessionSyncDone);
  const nextAutoSyncAt = useGameStore((s) => s.nextAutoSyncAt);
  const manualCooldownUntil = useGameStore((s) => s.manualCooldownUntil);
  const nextRetryAt = useGameStore((s) => s.nextRetryAt);

  const dig = useGameStore((s) => s.dig);
  const purchaseUpgrade = useGameStore((s) => s.purchaseUpgrade);
  const dismissOfflineSummary = useGameStore((s) => s.dismissOfflineSummary);
  const syncContributions = useGameStore((s) => s.syncContributions);

  const getAuthContext = useCallback(
    async (forceRefresh = false): Promise<AuthContext> => {
      let currentUser = auth.currentUser;
      if (!currentUser) {
        const cred = await signInAnonymously(auth);
        currentUser = cred.user;
        setUser(currentUser);
        useGameStore.getState().setPlayerUid(currentUser.uid);
      }
      const idToken = await currentUser.getIdToken(forceRefresh);
      return { uid: currentUser.uid, idToken };
    },
    [],
  );

  const triggerSync = useCallback(
    (trigger: SyncTrigger) => {
      void syncContributions(getAuthContext, { trigger });
    },
    [getAuthContext, syncContributions],
  );

  // 1. Hydrate local save (including v1 -> v2 migration) + claim single-active-tab lock
  useEffect(() => {
    const store = useGameStore.getState();
    if (!store.hydrated) {
      store.hydrateGame(Date.now());
      const afterHydrate = useGameStore.getState();
      if (
        afterHydrate.offlineSummary ||
        afterHydrate.unresolvedSubmission ||
        calculateSyncBatchRawPower(
          afterHydrate.pendingRawPower,
          afterHydrate.confirmedGlobalDepthMeters,
        ) >= 1
      ) {
        offlineReturnSyncPendingRef.current = true;
      }
    }

    const controller = createActiveTabController(() => {
      const current = useGameStore.getState();
      current.saveGame();
      current.setSecondaryTab(true);
    });
    tabControllerRef.current = controller;
    controller.claimLeadership();

    return () => {
      controller.cleanup();
      tabControllerRef.current = null;
    };
  }, []);

  // 2. Automatic Firebase Anonymous Auth (non-blocking for local gameplay)
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        setUser(currentUser);
        useGameStore.getState().setPlayerUid(currentUser.uid);
        if (offlineReturnSyncPendingRef.current && !document.hidden) {
          offlineReturnSyncPendingRef.current = false;
          triggerSync('offline_return');
        }
        return;
      }

      if (signingInRef.current) return;
      signingInRef.current = true;
      try {
        const cred = await signInAnonymously(auth);
        setUser(cred.user);
        useGameStore.getState().setPlayerUid(cred.user.uid);
        if (offlineReturnSyncPendingRef.current && !document.hidden) {
          offlineReturnSyncPendingRef.current = false;
          triggerSync('offline_return');
        }
      } catch {
        // Keep local gameplay fully functional if auth is temporarily unreachable
      } finally {
        signingInRef.current = false;
      }
    });

    return () => unsubscribe();
  }, [triggerSync]);

  // 3. Active simulation loop (5 Hz / 200ms delta), auto-save (5s), visibility/pagehide persistence & background sync
  useEffect(() => {
    if (!hydrated || isSecondaryTab) return;

    let simIntervalId: number | null = null;
    let saveIntervalId: number | null = null;
    let lastTickMs = Date.now();

    const startLoops = () => {
      if (simIntervalId === null) {
        lastTickMs = Date.now();
        simIntervalId = window.setInterval(() => {
          if (document.hidden || useGameStore.getState().isSecondaryTab) return;
          const now = Date.now();
          const elapsedSeconds = (now - lastTickMs) / 1000;
          lastTickMs = now;
          if (elapsedSeconds > 0) {
            useGameStore.getState().tick(elapsedSeconds, now);
          }
        }, SIMULATION_TICK_MS);
      }

      if (saveIntervalId === null) {
        saveIntervalId = window.setInterval(() => {
          const state = useGameStore.getState();
          if (!document.hidden && !state.isSecondaryTab && state.dirty) {
            state.saveGame();
          }
        }, AUTO_SAVE_INTERVAL_MS);
      }
    };

    const stopLoops = () => {
      if (simIntervalId !== null) {
        window.clearInterval(simIntervalId);
        simIntervalId = null;
      }
      if (saveIntervalId !== null) {
        window.clearInterval(saveIntervalId);
        saveIntervalId = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopLoops();
        const state = useGameStore.getState();
        state.saveGame();
        // Best-effort non-blocking background sync if eligible & auth already available
        if (auth.currentUser && !state.isSecondaryTab && !state.isSyncing) {
          triggerSync('background');
        }
      } else {
        const now = Date.now();
        useGameStore.getState().reconcileOfflineProgress(now);
        lastTickMs = now;
        startLoops();
        if (auth.currentUser) {
          triggerSync('offline_return');
        }
      }
    };

    const handlePageHide = () => {
      stopLoops();
      const state = useGameStore.getState();
      state.saveGame();
      if (auth.currentUser && !state.isSecondaryTab && !state.isSyncing) {
        triggerSync('background');
      }
    };

    if (!document.hidden) {
      startLoops();
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      stopLoops();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [hydrated, isSecondaryTab, triggerSync]);

  // 4. Automated synchronization scheduler (30s first sync, 5-min auto sync, backoff retries, network recovery)
  useEffect(() => {
    if (!hydrated || isSecondaryTab) return;

    const schedulerId = window.setInterval(() => {
      const now = Date.now();
      setUiNowMs(now);

      if (document.hidden) return;
      const state = useGameStore.getState();
      if (state.isSecondaryTab || state.isSyncing || !auth.currentUser) return;

      const hasEligible =
        Boolean(state.unresolvedSubmission) ||
        calculateSyncBatchRawPower(
          state.pendingRawPower,
          state.confirmedGlobalDepthMeters,
        ) >= 1;

      if (!hasEligible) {
        firstEligibleAtRef.current = null;
        return;
      }

      // Trigger retry when backoff elapses
      if (state.nextRetryAt !== null) {
        if (now >= state.nextRetryAt) {
          triggerSync('network_recovery');
        }
        return;
      }

      // First meaningful session contribution: ~30s after first eligible progress
      if (!state.firstSessionSyncDone) {
        if (firstEligibleAtRef.current === null) {
          firstEligibleAtRef.current = now;
        } else if (now - firstEligibleAtRef.current >= FIRST_SYNC_DELAY_MS) {
          triggerSync('first_session');
        }
        return;
      }

      // Normal 5-minute automatic sync
      if (state.nextAutoSyncAt !== null && now >= state.nextAutoSyncAt) {
        triggerSync('auto');
      }
    }, 1000);

    const handleOnline = () => {
      if (!document.hidden && auth.currentUser) {
        triggerSync('network_recovery');
      }
    };

    window.addEventListener('online', handleOnline);
    return () => {
      window.clearInterval(schedulerId);
      window.removeEventListener('online', handleOnline);
    };
  }, [hydrated, isSecondaryTab, triggerSync]);

  // 5. Visibility-aware 5-second global world polling (Phase 0 contract preserved)
  const pollWorld = useCallback(async () => {
    try {
      const data = await fetchWorldFromServer();
      const store = useGameStore.getState();
      store.updateGlobalDepth(data.total_depth_meters, data.updated_at);
      store.setConnectionStatus('connected');
    } catch {
      useGameStore.getState().setConnectionStatus('offline');
    }
  }, []);

  useEffect(() => {
    let pollIntervalId: number | null = null;

    const startPolling = () => {
      if (pollIntervalId !== null) return;
      void pollWorld();
      pollIntervalId = window.setInterval(() => {
        if (!document.hidden) {
          void pollWorld();
        }
      }, WORLD_POLL_INTERVAL_MS);
    };

    const stopPolling = () => {
      if (pollIntervalId !== null) {
        window.clearInterval(pollIntervalId);
        pollIntervalId = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopPolling();
      } else {
        startPolling();
      }
    };

    if (!document.hidden) {
      startPolling();
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [pollWorld]);

  const handleTakeOverTab = useCallback(() => {
    tabControllerRef.current?.claimLeadership();
    const store = useGameStore.getState();
    store.setSecondaryTab(false);
    store.hydrateGame(Date.now());
  }, []);

  const levels = { drillLevel, droneLevel, capacitorLevel };
  const stats = getDerivedStats(levels);
  const layer = getLayerForDepth(confirmedGlobalDepthMeters);
  const effectiveMetersPerTap = stats.digPowerPerTap / layer.resistance;
  const shortUid = user ? user.uid.slice(0, 8) : '--------';

  // Compute the next scheduled auto-sync timestamp for countdown display
  const nextScheduledSyncAt = !firstSessionSyncDone
    ? firstEligibleAtRef.current !== null
      ? firstEligibleAtRef.current + FIRST_SYNC_DELAY_MS
      : null
    : nextAutoSyncAt;

  return (
    <main className="min-h-screen bg-neutral-100 text-neutral-900 font-mono px-3 py-4 sm:py-6">
      <div className="w-full max-w-md mx-auto space-y-3">
        {isSecondaryTab && (
          <section
            role="alert"
            className="border-2 border-amber-500 bg-amber-50 p-3 text-xs space-y-2"
          >
            <div className="font-bold text-amber-900">
              Active in another tab
            </div>
            <p className="text-amber-800">
              Simulation and saving are paused in this tab to prevent duplicate
              earnings or contributions.
            </p>
            <button
              type="button"
              onClick={handleTakeOverTab}
              className="px-3 py-1.5 bg-neutral-900 text-white font-bold uppercase tracking-wider text-xs cursor-pointer"
            >
              Take Over Here
            </button>
          </section>
        )}

        {saveError && (
          <section
            role="alert"
            className="border border-amber-400 bg-amber-50 p-3 text-xs text-amber-900"
          >
            {saveError}
          </section>
        )}

        {offlineSummary && (
          <WelcomeBackBanner
            summary={offlineSummary}
            onDismiss={dismissOfflineSummary}
          />
        )}

        <GlobalExcavation
          layer={layer}
          connectionStatus={connectionStatus}
          shortUid={shortUid}
          fullUid={user?.uid ?? null}
        />

        <PersonalStats
          ore={ore}
          pendingRawPower={pendingRawPower}
          confirmedGlobalDepthMeters={confirmedGlobalDepthMeters}
          totalContributedMeters={totalContributedMeters}
          stats={stats}
          resistance={layer.resistance}
        />

        <DigButton
          orePerTap={stats.orePerTap}
          effectiveMetersPerTap={effectiveMetersPerTap}
          disabled={isSecondaryTab}
          onDig={dig}
        />

        <Workshop
          ore={ore}
          levels={levels}
          disabled={isSecondaryTab}
          onPurchase={purchaseUpgrade}
        />

        <SyncPanel
          pendingRawPower={pendingRawPower}
          confirmedGlobalDepthMeters={confirmedGlobalDepthMeters}
          resistance={layer.resistance}
          unresolvedSubmission={unresolvedSubmission}
          connectionStatus={connectionStatus}
          syncState={syncState}
          syncMessage={syncMessage}
          isSyncing={isSyncing}
          isComplete={layer.isComplete}
          disabled={isSecondaryTab}
          nowMs={uiNowMs}
          nextScheduledSyncAt={nextScheduledSyncAt}
          manualCooldownUntil={manualCooldownUntil}
          nextRetryAt={nextRetryAt}
          onSyncNow={() => triggerSync('manual')}
        />
      </div>
    </main>
  );
}
