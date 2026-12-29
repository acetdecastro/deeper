import { EARTH_TOTAL_DEPTH_METERS, UPGRADES } from '../game/config';
import { getDerivedStats, getEquipmentLevel } from '../game/economy/upgrades';
import type { UpgradeId } from '../game/types';
import type { GameStoreState, SyncContributionsOptions, useGameStore } from '../stores/gameStore';
import { AudioEngine, type Cue } from './engine';
import { preferenceKey, readPreferences } from './preferences';

// Audio is an observer. A broken device or a throwing Web Audio method must
// never escape into a store subscriber, input handler or save/transfer path.
function attempt<T>(action: () => T): T | undefined {
  try { return action(); } catch { return undefined; }
}

type Store = Pick<typeof useGameStore, 'getState' | 'subscribe'>;

export class GameplayAudio {
  private engine?: AudioEngine;
  private prefs = readPreferences();
  private listeners = new Set<() => void>();
  private state?: GameStoreState;
  private blocked = true;
  private modal = false;
  private visible = true;
  private simulating = false;
  private eligible = false;
  private working = false;
  private holding?: number;
  private coastUntil = 0;
  private pending?: Promise<boolean>;
  private retryAt = 0;
  private failures = 0;
  private lastPurchase?: { id: UpgradeId; level: number };

  constructor(private readonly create = () => new AudioEngine({ motorHandoff: true })) {}

  enabled = () => !this.prefs.masterMuted && !this.prefs.sfxMuted &&
    this.prefs.masterVolume > 0 && this.prefs.sfxVolume > 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private instance() {
    if (!this.engine) {
      this.engine = this.create();
      this.engine.setOwned(this.eligible);
      this.engine.setPassive(this.working);
    }
    return this.engine;
  }

  toggle = () => {
    attempt(() => {
      const engine = this.instance();
      const mute = this.enabled();
      engine.setPreferences(mute ? { masterMuted: true } : {
        masterMuted: false, sfxMuted: false,
        masterVolume: this.prefs.masterVolume || 1, sfxVolume: this.prefs.sfxVolume || 1,
      });
      this.prefs = engine.preferences;
      if (mute) this.resetHold();
      else if (this.eligible) this.unlock(true);
      for (const listener of this.listeners) listener();
    });
  };

  // Always enter unlock on the gesture stack. No retry timers. A restored
  // network allows the very next gesture to try again even during backoff.
  private unlock(force = false) {
    if (!this.enabled() || !this.visible || this.pending || this.engine?.ready ||
        (!force && performance.now() < this.retryAt)) return;
    attempt(() => {
      const engine = this.instance();
      const pending = this.pending = engine.unlock();
      const settled = () => {
        if (this.pending !== pending) return;
        this.pending = undefined;
        this.failures = engine.ready ? 0 : this.failures + 1;
        this.retryAt = this.failures < 2 ? 0 :
          performance.now() + Math.min(30, 2 ** (this.failures - 2)) * 1000;
      };
      void pending.then(settled, settled);
    });
  }

  guest() {
    // Warm the buffer cache while entry continues. Ownership remains closed.
    this.unlock(true);
  }

  private get owner() {
    const s = this.state;
    return !!s && s.hydrated && !s.isSecondaryTab && !s.identityRetired;
  }

  private get complete() {
    return (this.state?.confirmedGlobalDepthMeters ?? 0) >= EARTH_TOTAL_DEPTH_METERS;
  }

  private resetHold() {
    this.holding = undefined;
    this.coastUntil = 0;
  }

  private reconcile() {
    const eligible = this.owner && this.visible && !this.blocked && !this.modal;
    const working = eligible && this.simulating && !this.complete && !!this.state &&
      getDerivedStats(this.state).orePerSecond > 0;
    if (eligible !== this.eligible) {
      this.eligible = eligible;
      if (!eligible) this.resetHold();
      attempt(() => this.engine?.setOwned(eligible));
    }
    if (working !== this.working) {
      this.working = working;
      attempt(() => this.engine?.setPassive(working));
    }
  }

  setBlocked(value: boolean) {
    this.blocked = value;
    this.reconcile();
  }

  simulation(active: boolean) {
    this.simulating = active;
    this.reconcile();
  }

  private update = (next: GameStoreState) => {
    const previous = this.state;
    const wasComplete = this.complete;
    this.state = next;
    if (!wasComplete && this.complete) {
      this.resetHold();
      attempt(() => this.engine?.endHold(false));
    }
    if (!this.owner) this.lastPurchase = undefined;
    if (!previous || previous.isSecondaryTab !== next.isSecondaryTab ||
        previous.hydrated !== next.hydrated || previous.identityRetired !== next.identityRetired ||
        previous.droneLevel !== next.droneLevel || wasComplete !== this.complete) this.reconcile();
    if (this.eligible && !next.isSyncing && previous?.connectionStatus === 'offline' &&
        next.connectionStatus === 'connected') attempt(() => this.engine?.connectionRestored());
  };

  // App subscribes synchronously, ahead of React rendering the ownership notice.
  connect(store: Store) {
    this.update(store.getState());
    const unsubscribe = store.subscribe(this.update);
    const events = new AbortController();
    const options = { signal: events.signal, capture: true };
    const modal = () => {
      this.modal = !!document.querySelector('dialog[open]');
      this.reconcile();
    };
    const dialogs = new MutationObserver(modal);
    dialogs.observe(document.body, { subtree: true, attributeFilter: ['open'] });
    const visibility = (event?: Event) => {
      this.visible = event?.type !== 'pagehide' && !document.hidden;
      this.reconcile();
    };
    visibility();
    modal();
    document.addEventListener('visibilitychange', visibility, options);
    window.addEventListener('pagehide', visibility, options);
    window.addEventListener('pageshow', visibility, options);
    window.addEventListener('online', () => { this.retryAt = 0; }, options);

    window.addEventListener('storage', event => {
      if (event.key !== preferenceKey && event.key !== null) return;
      this.prefs = readPreferences();
      if (!this.enabled()) this.resetHold();
      // Reflect another tab's choice without echoing its write or unlocking.
      attempt(() => this.engine?.setPreferences(this.prefs, false));
      for (const listener of this.listeners) listener();
    }, options);

    // Never touch a provider popup's activation. Presses unlock before the
    // accepted game action. Assistive clicks have no preceding pointer press.
    const gesture = (event: PointerEvent | KeyboardEvent | MouseEvent) => {
      if (!event.isTrusted || !this.owner || this.blocked || !this.visible) return;
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      if (button?.matches(':disabled, .google-signin, .account-signout, [data-sound-toggle]')) return;
      if (this.modal && !button?.closest('dialog[aria-labelledby="welcome"]')) return;
      if (event instanceof KeyboardEvent) {
        if (event.repeat || event.isComposing || event.ctrlKey || event.altKey || event.metaKey ||
            (event.key !== ' ' && event.key !== 'Enter')) return;
        if (!button && (event.key !== ' ' || event.target !== document.body)) return;
      } else {
        if (!button || event.button !== 0) return;
        if (event.type === 'click') {
          if (event.detail !== 0) return;
        } else {
          const pointer = event as PointerEvent;
          if (!pointer.isPrimary) return;
          // Try immediately for a returning player's first long press. Some
          // browsers only grant touch/pen activation on release.
          if (pointer.type === 'pointerup') {
            if (pointer.pointerType !== 'mouse' && this.enabled())
              attempt(() => this.engine?.resumeOnRelease());
            return;
          }
        }
      }
      this.unlock();
    };
    document.addEventListener('pointerdown', gesture, options);
    document.addEventListener('pointerup', gesture, options);
    document.addEventListener('click', gesture, options);
    document.addEventListener('keydown', gesture, options);
    return () => {
      events.abort();
      dialogs.disconnect();
      unsubscribe();
      this.state = undefined;
      this.blocked = true;
      this.simulating = false;
      this.reconcile();
    };
  }

  dig(earned: number) {
    if (!(earned > 0) || !this.eligible || this.complete) return;
    attempt(() => {
      this.engine?.acceptedDig();
      this.engine?.orePickup();
    });
  }

  sustain(repress = false) {
    if (this.holding === this.engine?.holdGeneration || !this.eligible || !this.enabled() || this.complete || !this.engine ||
        (repress && performance.now() >= this.coastUntil)) return;
    // A pending resume can complete after the press threshold. Only a
    // subsequent accepted repeat may start a motor that was unavailable.
    if (attempt(() => this.engine?.startHold())) this.holding = this.engine.holdGeneration;
  }

  release() {
    if (this.holding === undefined) return;
    const interrupted = this.holding !== this.engine?.holdGeneration;
    this.holding = undefined;
    if (interrupted) return;
    this.coastUntil = performance.now() + 80;
    attempt(() => this.engine?.endHold());
  }

  cue(id: Cue) {
    if (this.eligible) attempt(() => this.engine?.cue(id));
  }

  purchased(id: UpgradeId, before: number) {
    if (!this.state || this.state.saveError) return;
    const level = getEquipmentLevel(this.state, id);
    if (level !== before + 1 || (this.lastPurchase?.id === id && this.lastPurchase.level === level)) return;
    this.lastPurchase = { id, level };
    this.cue(level === UPGRADES[id].maxLevel ? 'upgrade_max' : 'upgrade_success');
  }

  collected(ore: number) {
    // close() is synchronous. The dialog observer runs one microtask later.
    this.modal = !!document.querySelector('dialog[open]');
    this.reconcile();
    if (ore > 0) this.cue('offline_collect');
  }

  observeSync: NonNullable<SyncContributionsOptions['observe']> = trigger => {
    const engine = this.engine;
    if (!engine || !this.eligible || trigger === 'background') return;
    const operation = engine.beginSync(trigger);
    return outcome => {
      if (engine === this.engine && this.eligible) engine.finishSync(operation, outcome);
    };
  };

  dispose() {
    const engine = this.engine;
    this.pending = this.engine = undefined;
    this.failures = this.retryAt = 0;
    this.resetHold();
    if (engine) void engine.dispose().catch(() => {});
  }
}

export const gameplayAudio = new GameplayAudio();
