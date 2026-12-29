import { roundKey } from './services/generation';
import { admission, PLAYTEST_LIMIT, type PlaytestConfig } from './services/admission';
import { EarlyAccess, PlaytestNotice } from './components/Playtest';
import { Guide, type GuideActions } from './tutorial/Guide';
import { SaveWarning, TabNotice } from './components/TabNotice';
import type { Renderer } from './components/GameCanvas';
import { gameplayAudio } from './audio/gameplay';
import { SoundButton } from './components/SoundButton';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { getAuthContext } from './services/account';
import { useAccount } from './services/useAccount';
import { BottomNav, type AppTab } from './components/BottomNav';
import { Icon } from './components/Icon';
import { DigTab, SyncPanel } from './components/DigTab';
import { WelcomeBackBanner } from './components/WelcomeBackBanner';
import { Workshop } from './components/Workshop';
import { WorldTab } from './components/WorldTab';
import { auth } from './firebase';
import {
  AUTO_SAVE_INTERVAL_MS,
  FIRST_SYNC_DELAY_MS,
  SIMULATION_TICK_MS,
  WORLD_POLL_INTERVAL_MS,
} from './game/config';
import { getDerivedStats, getEquipmentLevel } from './game/economy/upgrades';
import { calculateSyncBatchRawPower } from './game/engine/simulation';
import { formatOre } from './game/format';
import { getLayerForDepth } from './game/progression/layers';
import {
  createActiveTabController,
  type ActiveTabController,
  type TabStatus,
  type RestoreIntent,
} from './services/ownership';
import { worldRequest, launchDepth } from './startup';
import { hasGuestProgress, useGameStore, type SyncTrigger } from './stores/gameStore';

const ACTIVITY_POLL_INTERVAL_MS = 60_000;

const pendingTourKey = 'deeper:playtest:01:pending-tour';

function saveWaitingMiner() {
  const state = useGameStore.getState();
  if (state.dirty || (state.saveError && !state.corruptedSaveDetected)) state.saveGame();
}

const desktopQuery = '(min-width: 1180px) and (min-height: 650px)';
const viewPreference = 'deeper:ui:cinematic';

export default function App({
  fresh = false,
  entering = false,
  intent,
  playtest,
  onPrepared,
}: {
  fresh?: boolean;
  entering?: boolean;
  intent?: RestoreIntent;
  playtest?: PlaytestConfig;
  onPrepared: (ready: boolean) => void;
}) {
  const [wide, setWide] = useState(() => matchMedia(desktopQuery).matches);
  const [cinematic, setCinematic] = useState(() => {
    try {
      return localStorage.getItem(viewPreference) === 'true';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const media = matchMedia(desktopQuery);
    const resize = () => setWide(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  const immersive = wide && cinematic;
  const setMode = useCallback((enabled: boolean) => {
    setCinematic(enabled);
    gameplayAudio.cue('ui_tab');
    try {
      localStorage.setItem(viewPreference, String(enabled));
    } catch {
      /* The preference is session-only when storage is blocked. */
    }
  }, []);
  useEffect(() => {
    if (!immersive) return;
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        document.querySelector('dialog[open], [aria-modal="true"], [role="dialog"]') ||
        (event.target instanceof Element &&
          event.target.closest(
            'select, input, textarea, [contenteditable], [aria-expanded="true"]',
          ))
      )
        return;
      setMode(false);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [immersive, setMode]);
  const [activeTab, setActiveTab] = useState<AppTab>('dig');
  const [uiNowMs, setUiNowMs] = useState<number>(() => Date.now());
  const [tabStatus, setTabStatus] = useState<TabStatus | null>(null);
  const tabControllerRef = useRef<ActiveTabController | null>(null);
  const [recoverUid, setRecoverUid] = useState<string>();
  const account = useAccount(() => window.location.reload(), tabControllerRef, recoverUid);
  useLayoutEffect(() => gameplayAudio.connect(useGameStore), []);
  const playerUid = useGameStore((s) => s.playerUid);
  const firstEligibleAtRef = useRef<number | null>(null);
  const offlineReturnSyncPendingRef = useRef(false);
  const profileFetchedUidRef = useRef<string | null>(null);

  const ore = useGameStore((s) => s.ore);
  const pendingRawPower = useGameStore((s) => s.pendingRawPower);
  const totalContributedMeters = useGameStore((s) => s.totalContributedMeters);
  const confirmedGlobalDepthMeters = useGameStore((s) => s.confirmedGlobalDepthMeters);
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
  const isSecondaryTab = useGameStore((s) => !s.hydrated || s.isSecondaryTab);
  const hydrated = useGameStore((s) => s.hydrated);
  // Hydration can create an empty first save before a slot becomes free.
  // Keep eligibility across reloads until the guide can check the profile.
  const [waitingMiner] = useState(() => {
    if (!playtest || intent) return null;
    try {
      return localStorage.getItem(roundKey(pendingTourKey));
    } catch {
      return null;
    }
  });
  const admissionStatus = useSyncExternalStore(admission.subscribe, admission.snapshot);
  const admitted = !playtest || (admissionStatus === 'ready' && admission.canPlay(playerUid));
  const atBoundary = !!playtest && confirmedGlobalDepthMeters >= PLAYTEST_LIMIT;
  const paused = isSecondaryTab || !admitted || atBoundary;
  useLayoutEffect(() => {
    gameplayAudio.setBlocked(entering || paused || account.busy || !!account.collision);
  }, [entering, paused, account.busy, account.collision]);
  useEffect(() => {
    if (!playtest || isSecondaryTab || !playerUid) return;
    const state = useGameStore.getState;
    if (fresh && (!intent || intent.action === 'freshGuest')) {
      try {
        localStorage.setItem(roundKey(pendingTourKey), playerUid);
      } catch {
        /* Optional preference. */
      }
    }
    return admission.open({
      uid: playerUid,
      current: () =>
        !state().isSecondaryTab &&
        state().playerUid === playerUid &&
        auth.currentUser?.uid === playerUid,
      token: async () => (await getAuthContext()).idToken,
      save: saveWaitingMiner,
    });
  }, [playtest, isSecondaryTab, playerUid, fresh, intent]);
  useEffect(() => {
    if (!playtest || isSecondaryTab || admitted) return;
    const hide = () => {
      if (document.hidden) saveWaitingMiner();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', saveWaitingMiner);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', saveWaitingMiner);
    };
  }, [playtest, isSecondaryTab, admitted]);
  useEffect(() => {
    if (playtest && admitted && !isSecondaryTab) onPrepared(true);
  }, [playtest, admitted, isSecondaryTab, onPrepared]);

  const profileLoaded = useGameStore((s) => s.profileLoaded);
  useEffect(() => {
    if (!playtest || paused || entering || !profileLoaded) return;
    try {
      if (localStorage.getItem(roundKey(pendingTourKey)) === playerUid)
        localStorage.removeItem(roundKey(pendingTourKey));
    } catch {
      /* Optional preference. */
    }
  }, [playtest, paused, entering, profileLoaded, playerUid]);

  const firstSessionSyncDone = useGameStore((s) => s.firstSessionSyncDone);
  const nextAutoSyncAt = useGameStore((s) => s.nextAutoSyncAt);
  const manualCooldownUntil = useGameStore((s) => s.manualCooldownUntil);
  const nextRetryAt = useGameStore((s) => s.nextRetryAt);

  const profile = useGameStore((s) => s.profile);
  const profileLoading = useGameStore((s) => s.profileLoading);
  const profileError = useGameStore((s) => s.profileError);
  const rerollCooldownUntil = useGameStore((s) => s.rerollCooldownUntil);

  const leaderboard = useGameStore((s) => s.leaderboard);
  const totalUniqueDiggers = useGameStore((s) => s.totalUniqueDiggers);
  const recentActivity = useGameStore((s) => s.recentActivity);
  const leaderboardUpdatedAt = useGameStore((s) => s.leaderboardUpdatedAt);
  const activityUpdatedAt = useGameStore((s) => s.activityUpdatedAt);
  const communityLoading = useGameStore((s) => s.communityLoading);
  const communityError = useGameStore((s) => s.communityError);

  const dig = useGameStore((s) => s.dig);
  const guide = useRef<GuideActions>(null);
  const priorIdentity = useRef(false);
  // Changing onDig tears down DigButton's pointer and keyboard hold.
  const manualDig = useCallback(() => {
    const earned = dig();
    if (earned > 0) {
      gameplayAudio.dig(earned);
      guide.current?.act('dug');
    }
    return earned;
  }, [dig]);
  const onHold = useCallback((held: boolean) => guide.current?.hold(held), []);
  const purchaseUpgrade = useGameStore((s) => s.purchaseUpgrade);
  const dismissOfflineSummary = useGameStore((s) => s.dismissOfflineSummary);
  const syncContributions = useGameStore((s) => s.syncContributions);
  const loadProfile = useGameStore((s) => s.loadProfile);
  const rerollCallsign = useGameStore((s) => s.rerollCallsign);
  const updateCountry = useGameStore((s) => s.updateCountry);
  const loadActivity = useGameStore((s) => s.loadActivity);
  const loadCommunity = useGameStore((s) => s.loadCommunity);

  const triggerSync = useCallback(
    (trigger: SyncTrigger) => {
      void syncContributions(getAuthContext, { trigger, observe: gameplayAudio.observeSync });
    },
    [getAuthContext, syncContributions],
  );

  // A poll can arrive before a lost final receipt. Reconcile its existing ID
  // once on entry, never start another batch or a retry loop at the limit.
  useEffect(() => {
    if (!atBoundary || !admitted || isSecondaryTab) return;
    saveWaitingMiner();
    if (unresolvedSubmission) triggerSync('offline_return');
  }, [atBoundary, admitted, isSecondaryTab, unresolvedSubmission, triggerSync]);

  // Initial acquisition and explicit takeover share the same commit barrier.
  useEffect(() => {
    let firstLoad = true;
    const controller = createActiveTabController(
      useGameStore,
      setTabStatus,
      () => {
        if (auth.currentUser) useGameStore.getState().setPlayerUid(auth.currentUser.uid);
        if (!firstLoad) return;
        firstLoad = false;
        // A provider or anonymous session restored before guest creation may
        // already have a profile even when local progression is absent.
        priorIdentity.current = !!auth.currentUser;
        const loaded = useGameStore.getState();
        const initial = launchDepth();
        if (initial) loaded.updateGlobalDepth(initial.total_depth_meters, initial.updated_at);
        if (
          loaded.offlineSummary ||
          loaded.unresolvedSubmission ||
          calculateSyncBatchRawPower(loaded.pendingRawPower, loaded.confirmedGlobalDepthMeters) >= 1
        ) {
          if (!playtest && auth.currentUser && !document.hidden) triggerSync('offline_return');
          else offlineReturnSyncPendingRef.current = true;
        }
      },
      { current: () => auth.currentUser, intent, missing: setRecoverUid },
    );
    tabControllerRef.current = controller;
    // A slow Firebase restore must not be taken as evidence of a new guest.
    const waiting = () => setTabStatus('authWaiting');
    const timer = window.setTimeout(waiting, 5000);
    void auth
      .authStateReady()
      .then(controller.claimLeadership, waiting)
      .finally(() => clearTimeout(timer));

    return () => {
      clearTimeout(timer);
      controller.cleanup();
      tabControllerRef.current = null;
    };
  }, [triggerSync, intent, playtest]);

  // A hidden or waiting owner may have missed visibilitychange. Account for
  // that time with the existing offline cap before resuming ticks or sync.
  useEffect(() => {
    if (!playtest || paused || document.hidden) return;
    const state = useGameStore.getState();
    if (state.droneLevel && Date.now() > state.lastAccountedAt) {
      state.reconcileOfflineProgress();
    }
  }, [playtest, paused]);

  // Only a hydrated owner may request a private profile. A successful link
  // has the same UID and needs neither a second fetch nor a store reset.
  useEffect(() => {
    if (paused) {
      // A returning owner can have the same UID and a newer checkpoint.
      profileFetchedUidRef.current = null;
      return;
    }
    if (!playerUid || auth.currentUser?.uid !== playerUid) return;
    const refresh = () => {
      if (useGameStore.getState().isSecondaryTab) return;
      if (profileFetchedUidRef.current !== playerUid || useGameStore.getState().profileError) {
        profileFetchedUidRef.current = playerUid;
        void loadProfile(getAuthContext);
      }
    };
    refresh();
    window.addEventListener('online', refresh);
    if (offlineReturnSyncPendingRef.current && !document.hidden) {
      offlineReturnSyncPendingRef.current = false;
      triggerSync('offline_return');
    }
    return () => window.removeEventListener('online', refresh);
  }, [paused, playerUid, loadProfile, triggerSync]);

  // 3. Active simulation loop (5 Hz), auto-save (5s), visibility/pagehide persistence & background sync
  useEffect(() => {
    if (!hydrated || paused) return;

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
        gameplayAudio.simulation(true);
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
        gameplayAudio.simulation(false);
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
  }, [hydrated, paused, triggerSync]);

  // 4. Automated synchronization scheduler (30s first sync, 5m auto sync, backoff retries, network recovery)
  useEffect(() => {
    if (!hydrated || paused) return;

    const schedulerId = window.setInterval(() => {
      const now = Date.now();
      setUiNowMs(now);

      if (document.hidden) return;
      const state = useGameStore.getState();
      if (state.isSecondaryTab || state.isSyncing || !auth.currentUser) return;

      const hasEligible =
        Boolean(state.unresolvedSubmission) ||
        calculateSyncBatchRawPower(state.pendingRawPower, state.confirmedGlobalDepthMeters) >= 1;

      if (!hasEligible) {
        firstEligibleAtRef.current = null;
        return;
      }

      if (state.nextRetryAt !== null) {
        if (now >= state.nextRetryAt) {
          triggerSync('network_recovery');
        }
        return;
      }

      if (!state.firstSessionSyncDone) {
        if (firstEligibleAtRef.current === null) {
          firstEligibleAtRef.current = now;
        } else if (now - firstEligibleAtRef.current >= FIRST_SYNC_DELAY_MS) {
          triggerSync('first_session');
        }
        return;
      }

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
  }, [hydrated, paused, triggerSync]);

  // 5. Visibility-aware 5-second global world polling (Phase 0 contract preserved)
  const pollWorld = useCallback(async () => {
    try {
      const data = await worldRequest();
      const store = useGameStore.getState();
      store.updateGlobalDepth(data.total_depth_meters, data.updated_at);
      store.setConnectionStatus('connected');
    } catch {
      useGameStore.getState().setConnectionStatus('offline');
    }
  }, []);

  useEffect(() => {
    if (!admitted || atBoundary) return;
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
  }, [pollWorld, admitted, atBoundary]);

  // 6. Lightweight 60-second recent activity polling while visible
  useEffect(() => {
    if (!admitted || atBoundary) return;
    let activityIntervalId: number | null = null;

    const startActivityPolling = () => {
      if (activityIntervalId !== null) return;
      void loadActivity();
      activityIntervalId = window.setInterval(() => {
        if (!document.hidden) {
          void loadActivity();
        }
      }, ACTIVITY_POLL_INTERVAL_MS);
    };

    const stopActivityPolling = () => {
      if (activityIntervalId !== null) {
        window.clearInterval(activityIntervalId);
        activityIntervalId = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopActivityPolling();
      } else {
        startActivityPolling();
      }
    };

    if (!document.hidden) {
      startActivityPolling();
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      stopActivityPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [loadActivity, admitted, atBoundary]);

  const showDig = wide || activeTab === 'dig';
  const renderer = useRef<Renderer>(undefined);
  const celebrateOnReturn = useRef(false);
  useEffect(() => {
    if (showDig && celebrateOnReturn.current) {
      renderer.current?.feedback('upgrade');
      celebrateOnReturn.current = false;
    }
  }, [showDig]);
  const showWorld = wide || activeTab === 'world';
  const showWorkshop = wide || activeTab === 'workshop';

  // Fetch the same cached snapshot whenever the community panel opens.
  useEffect(() => {
    if (showWorld && admitted) {
      void loadCommunity();
    }
  }, [showWorld, loadCommunity, admitted]);

  const handleTakeOverTab = useCallback(() => {
    tabControllerRef.current?.claimLeadership();
  }, []);

  const ownershipNotice = tabStatus && (
    <TabNotice
      recovery={recoverUid ? account : undefined}
      status={tabStatus}
      saveError={saveError}
      onTakeOver={
        tabStatus === 'changed' || tabStatus === 'authWaiting'
          ? () => window.location.reload()
          : handleTakeOverTab
      }
    />
  );
  // A secondary document keeps takeover and recovery, without mounting
  // a game canvas behind the dialog (including at the Core boundary).
  if (playtest && isSecondaryTab && ownershipNotice) return ownershipNotice;

  // Keep the ownership controller mounted during waits. The actual controls,
  // canvas, tutorial, simulation and polls stay out of the waiting room.
  if (playtest && !admitted) {
    const recoverGuest =
      admissionStatus === 'deleted' &&
      auth.currentUser?.isAnonymous &&
      auth.currentUser.uid === playerUid &&
      !hasGuestProgress(useGameStore.getState());
    const signupFailed = !playerUid && !!account.retryGuest;
    return (
      <PlaytestNotice
        status={
          signupFailed
            ? navigator.onLine
              ? 'auth'
              : 'offline'
            : admissionStatus === 'deleted' && !recoverGuest
              ? 'auth'
              : admissionStatus === 'ready'
                ? 'checking'
                : admissionStatus
        }
        maxPlayers={playtest.maxPlayers}
        saveFailed={!!saveError}
        onRetry={
          recoverGuest
            ? account.recoverDeletedGuest
            : signupFailed
              ? account.retryGuest!
              : admission.retry
        }
      />
    );
  }

  if (playtest && atBoundary && admitted && !isSecondaryTab) {
    return (
      <PlaytestNotice
        status="boundary"
        maxPlayers={playtest.maxPlayers}
        feedbackUrl={playtest.feedbackUrl}
        saveFailed={!!saveError}
        onRetry={admission.retry}
      />
    );
  }

  const levels = { drillLevel, droneLevel, capacitorLevel };
  const stats = getDerivedStats(levels);
  const layer = getLayerForDepth(confirmedGlobalDepthMeters);

  const nextScheduledSyncAt = !firstSessionSyncDone
    ? firstEligibleAtRef.current !== null
      ? firstEligibleAtRef.current + FIRST_SYNC_DELAY_MS
      : null
    : nextAutoSyncAt;

  const syncProps = {
    layer,
    connectionStatus,
    pendingRawPower,
    unresolvedSubmission,
    syncState,
    syncMessage,
    isSyncing,
    isSecondaryTab,
    nowMs: uiNowMs,
    nextScheduledSyncAt,
    manualCooldownUntil,
    nextRetryAt,
    onSyncNow: () => triggerSync('manual'),
  };
  return (
    <main inert={entering} className={immersive ? 'shell cinematic' : 'shell'}>
      <header className="mast">
        {saveError && !isSecondaryTab && !(showDig && offlineSummary) ? (
          <SaveWarning message={saveError} />
        ) : (
          <h1>
            <img src="/assets/deeper/ui/logo.png" width="145" height="38" alt="DEEPER" />
            {playtest && <EarlyAccess />}
          </h1>
        )}
        <div className="ore" aria-label={`Available ore: ${formatOre(ore)}`} title={formatOre(ore)}>
          <Icon name="ore" />
          {ore >= 1000000
            ? ore.toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 2 })
            : formatOre(ore)}
        </div>
        <SoundButton />
        {wide && (
          <button
            type="button"
            className="steel"
            aria-label={cinematic ? 'Show HUD' : 'Cinematic mode'}
            aria-pressed={cinematic}
            onClick={() => setMode(!cinematic)}
          >
            <Icon name={cinematic ? 'show-hud' : 'cinematic-hide-hud'} />
            {cinematic ? 'Show HUD' : 'Cinematic'}
          </button>
        )}
      </header>

      {isSecondaryTab
        ? ownershipNotice
        : showDig && (
            <WelcomeBackBanner
              summary={offlineSummary}
              onDismiss={() => {
                const summary = useGameStore.getState().offlineSummary;
                dismissOfflineSummary();
                if (summary) gameplayAudio.collected(summary.oreEarned);
              }}
              saveError={saveError}
            />
          )}

      <div className={showDig ? 'layout' : 'layout browsing'}>
        <DigTab
          active={showDig}
          layer={layer}
          nowMs={uiNowMs}
          pendingRawPower={pendingRawPower}
          connectionStatus={connectionStatus}
          isSecondaryTab={isSecondaryTab || entering}
          sync={<SyncPanel {...syncProps} />}
          renderer={renderer}
          cinematic={immersive}
          profile={profile}
          ore={ore}
          totalContributedMeters={totalContributedMeters}
          stats={stats}
          recentActivity={recentActivity}
          onDig={manualDig}
          onHold={onHold}
        />

        {showWorkshop && (
          <aside className="workshop panel" aria-label="Workshop">
            <Workshop
              ore={ore}
              levels={levels}
              disabled={isSecondaryTab}
              onExpand={() => guide.current?.act('workshop')}
              onPurchase={(id) => {
                const before = getEquipmentLevel(useGameStore.getState(), id);
                if (purchaseUpgrade(id)) {
                  gameplayAudio.purchased(id, before);
                  if (!showDig) celebrateOnReturn.current = true;
                }
              }}
            />
          </aside>
        )}

        {showWorld && (
          <WorldTab
            feedbackUrl={playtest?.feedbackUrl}
            account={account}
            onHowToPlay={() => {
              guide.current?.replay();
              gameplayAudio.cue('ui_primary');
            }}
            sync={!wide && <SyncPanel {...syncProps} />}
            layer={layer}
            totalUniqueDiggers={totalUniqueDiggers}
            totalContributedMeters={totalContributedMeters}
            leaderboard={leaderboard}
            recentActivity={recentActivity}
            leaderboardUpdatedAt={leaderboardUpdatedAt}
            activityUpdatedAt={activityUpdatedAt}
            communityLoading={communityLoading}
            communityError={communityError}
            profile={profile}
            profileLoading={profileLoading}
            profileError={profileError}
            rerollCooldownUntil={rerollCooldownUntil}
            nowMs={uiNowMs}
            onRefreshCommunity={() => void loadCommunity({ force: true })}
            onRerollCallsign={() => void rerollCallsign(getAuthContext)}
            onChangeCountry={(code) => void updateCountry(getAuthContext, code)}
          />
        )}
        {!entering && !isSecondaryTab && (
          <Guide
            ref={guide}
            layer={layer.id}
            fresh={fresh || (!!waitingMiner && waitingMiner === playerUid)}
            priorIdentity={priorIdentity.current}
            checkpoint={!!intent && intent.action !== 'freshGuest'}
            wide={wide}
            browsing={!showDig}
            blocked={
              immersive || account.busy || account.collision || !!saveError || !!offlineSummary
            }
          />
        )}
      </div>

      {!wide && (
        <BottomNav
          activeTab={activeTab}
          onSelectTab={(tab) => {
            if (tab !== 'dig') guide.current?.act(tab);
            if (tab !== activeTab) gameplayAudio.cue('ui_tab');
            setActiveTab(tab);
          }}
        />
      )}
    </main>
  );
}
