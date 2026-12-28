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
  SIMULATION_TICK_MS,
  WORLD_POLL_INTERVAL_MS,
} from './game/config';
import { getDerivedStats } from './game/economy/upgrades';
import { getLayerForDepth } from './game/progression/layers';
import {
  createActiveTabController,
  type ActiveTabController,
} from './services/persistence';
import { fetchWorldFromServer } from './services/sync';
import { useGameStore } from './stores/gameStore';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const signingInRef = useRef(false);
  const tabControllerRef = useRef<ActiveTabController | null>(null);

  const ore = useGameStore((s) => s.ore);
  const pendingMeters = useGameStore((s) => s.pendingMeters);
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

  const dig = useGameStore((s) => s.dig);
  const purchaseUpgrade = useGameStore((s) => s.purchaseUpgrade);
  const dismissOfflineSummary = useGameStore((s) => s.dismissOfflineSummary);
  const syncContributions = useGameStore((s) => s.syncContributions);

  // 1. Hydrate local save + claim single-active-tab lock
  useEffect(() => {
    const store = useGameStore.getState();
    if (!store.hydrated) {
      store.hydrateGame(Date.now());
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
        return;
      }

      if (signingInRef.current) return;
      signingInRef.current = true;
      try {
        const cred = await signInAnonymously(auth);
        setUser(cred.user);
        useGameStore.getState().setPlayerUid(cred.user.uid);
      } catch {
        // Keep local gameplay fully functional if auth is temporarily unreachable
      } finally {
        signingInRef.current = false;
      }
    });

    return () => unsubscribe();
  }, []);

  // 3. Active simulation loop (5 Hz / 200ms using elapsed delta) + visibility/pagehide persistence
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
        useGameStore.getState().saveGame();
      } else {
        const now = Date.now();
        useGameStore.getState().reconcileOfflineProgress(now);
        lastTickMs = now;
        startLoops();
      }
    };

    const handlePageHide = () => {
      stopLoops();
      useGameStore.getState().saveGame();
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
  }, [hydrated, isSecondaryTab]);

  // 4. Visibility-aware 5-second global world polling (Phase 0 contract preserved)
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

  const handleSyncNow = useCallback(async () => {
    await syncContributions(async () => {
      if (auth.currentUser) {
        return auth.currentUser.getIdToken();
      }
      const cred = await signInAnonymously(auth);
      setUser(cred.user);
      useGameStore.getState().setPlayerUid(cred.user.uid);
      return cred.user.getIdToken();
    });
  }, [syncContributions]);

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
          pendingMeters={pendingMeters}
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
          pendingMeters={pendingMeters}
          confirmedGlobalDepthMeters={confirmedGlobalDepthMeters}
          unresolvedSubmission={unresolvedSubmission}
          connectionStatus={connectionStatus}
          syncState={syncState}
          syncMessage={syncMessage}
          isSyncing={isSyncing}
          isComplete={layer.isComplete}
          disabled={isSecondaryTab}
          onSyncNow={() => void handleSyncNow()}
        />
      </div>
    </main>
  );
}
