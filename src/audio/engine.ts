import { manifest, prepareBuffer, type SoundId } from './assets';
import { createDrilling, fatigue, randomStream, shuffleBag, variation } from './drilling';
import { Mixer } from './mixer';
import { normalize, readPreferences, savePreferences, type AudioPreferences } from './preferences';
import { SyncPolicy, type SyncOperation, type SyncOutcome, type SyncTrigger } from './synchronization';

type Context = AudioContext | OfflineAudioContext;
export interface AudioOptions {
  seed?: number;
  /** Gameplay shares one motor bed. The isolated lab can audition both independently. */
  motorHandoff?: boolean;
  createContext?: () => Context;
  fetchAsset?: (id: SoundId, url: string, signal: AbortSignal) => Promise<ArrayBuffer>;
}

export type Cue = Extract<SoundId, `ui_${string}` | `robot_${string}` | `upgrade_${string}` |
  'offline_collect' | 'insufficient_ore'>;

async function fetchAsset(_id: SoundId, url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('SFX unavailable');
  return response.arrayBuffer();
}

const ids = Object.keys(manifest) as SoundId[];
const first: SoundId[] = ['ui_primary', 'dig_impact_01', 'dig_impact_02', 'dig_impact_03', 'dig_impact_04',
  'sync_success', 'drill_start', 'drill_loop', 'rock_crunch_01', 'rock_crunch_02', 'rock_crunch_03',
  'rock_crunch_04', 'drill_stop_01', 'drill_stop_02'];
const preloadOrder = [...new Set([...first, ...ids])];

// One instance per application. The caller owns gestures and gameplay state.
// Transients are never queued, even while assets are loading.
export class AudioEngine {
  private ctx?: Context;
  private mixer?: Mixer;
  private readonly buffers = new Map<SoundId, AudioBuffer>();
  private readonly failed = new Set<SoundId>();
  private readonly abort = new AbortController();
  private readonly sync = new SyncPolicy();
  private readonly drilling;
  private readonly random;
  private readonly nextStop;
  private readonly nextOre;
  private oreReady = 0;
  private unlocking?: Promise<boolean>;
  private suspendTimer?: ReturnType<typeof setTimeout>;
  private prefs = readPreferences();
  private visible = true;
  private owned = true;
  private disposed = false;
  private passive = false;
  private holdStart?: number;
  private motorAt = 0;
  private coastUntil = 0;
  private readonly lastHit = new Map<string, SoundId>();

  constructor(private readonly options: AudioOptions = {}) {
    const seed = options.seed ?? Math.floor(Math.random() * 0x100000000);
    this.drilling = createDrilling(seed);
    this.random = randomStream(seed);
    this.nextStop = shuffleBag(['drill_stop_01', 'drill_stop_02'] as const, this.random);
    this.nextOre = shuffleBag(['ore_pickup_01', 'ore_pickup_02'] as const, this.random);
  }

  // Web Audio cannot abort decodeAudioData. Keep at most one outstanding
  // predecessor per ID alongside a recovery attempt, even for custom loaders
  // that ignore abort. Only the worker that wins the deadline may publish.
  private readonly loading = new Map<SoundId, number>();

  private async loadBuffer(ctx: Context, id: SoundId) {
    const count = this.loading.get(id) ?? 0;
    if (count >= 2) throw Error('Previous attempts still pending');
    this.loading.set(id, count + 1);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    this.abort.signal.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(cancel, 10_000);
    const { signal } = controller;
    const cancelled = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    const run = async () => {
      try {
        const load = this.options.fetchAsset ?? fetchAsset;
        const bytes = await load(id, '/assets/deeper/audio/sfx/' + manifest[id].file, signal);
        if (signal.aborted) throw signal.reason;
        return await ctx.decodeAudioData(bytes);
      } finally {
        if (!this.disposed) {
          const remaining = this.loading.get(id)! - 1;
          if (remaining) this.loading.set(id, remaining);
          else this.loading.delete(id);
        }
      }
    };
    try {
      return await Promise.race([run(), cancelled]);
    } finally {
      clearTimeout(timeout);
      this.abort.signal.removeEventListener('abort', cancel);
    }
  }

  private async preload(ctx: Context) {
    // One pass per deliberate unlock. Failed entries wait for another gesture.
    const queue = preloadOrder.filter(id => !this.buffers.has(id));
    const worker = async () => {
      while (!this.disposed && queue.length) {
        const id = queue.shift()!;
        try {
          const buffer = await this.loadBuffer(ctx, id);
          if (this.disposed) return;
          this.buffers.set(id, prepareBuffer(id, buffer));
          this.failed.delete(id);
          if (id === 'passive_rig') this.reconcileRig();
          if (id === 'drill_loop') this.reconcileMotor();
        } catch {
          if (this.disposed) return;
          if (this.failed.has(id)) continue;
          this.failed.add(id);
          console.warn('Unavailable DEEPER sound:', id);
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
  }

  private readonly onVisibility = () => this.setVisible(!document.hidden);
  private readonly onPageHide = () => this.setVisible(false);
  private readonly onBlur = () => this.endHold(false);
  private readonly onState = () => {
    if (this.disposed) return;
    if (this.running) this.reconcileRig();
    else this.silence(0);
  };

  private listen() {
    const options = { signal: this.abort.signal };
    if (this.ctx && !('startRendering' in this.ctx)) {
      this.ctx.addEventListener?.('statechange', this.onState, options);
    }
    if (typeof window === 'undefined') return;
    document.addEventListener('visibilitychange', this.onVisibility, options);
    window.addEventListener('pagehide', this.onPageHide, options);
    window.addEventListener('pageshow', this.onVisibility, options);
    window.addEventListener('blur', this.onBlur, options);
  }

  // Invoke directly inside a trusted pointer/key handler. Construction and
  // resume must both happen before yielding to other work (mobile Safari).
  unlock(): Promise<boolean> {
    if (this.disposed || !this.visible || (typeof document !== 'undefined' && document.hidden)) {
      return Promise.resolve(false);
    }
    if (this.unlocking) return this.unlocking;
    this.unlocking = this.initialize().finally(() => { this.unlocking = undefined; });
    return this.unlocking;
  }

  // A touch-down resume can remain pending until a browser grants activation
  // on touch-up. Wake that same context without starting a second preload.
  resumeOnRelease() {
    const ctx = this.ctx;
    if (!ctx || !this.visible || 'startRendering' in ctx || ctx.state === 'running') return;
    if (this.unlocking) void ctx.resume().catch(() => {});
    else void this.unlock();
  }

  private async initialize() {
    try {
      if (!this.ctx) {
        this.ctx = this.options.createContext?.() ?? new AudioContext({ latencyHint: 'interactive' });
        this.listen();
      }
      const ctx = this.ctx;
      this.mixer ??= new Mixer(ctx, this.prefs, this.options.motorHandoff);
      // Resume on the gesture stack, then let unlock publish its shared promise
      // before even a synchronous loader can call back into the engine.
      const resume = !('startRendering' in ctx) && ctx.state !== 'running' ? ctx.resume() : undefined;
      await resume;
      if (this.disposed || !this.visible || !this.running) return false;
      if (this.buffers.size < ids.length) await this.preload(ctx);
      this.reconcileRig();
      return this.running && this.visible && this.buffers.size > 0;
    } catch {
      // Autoplay restrictions and missing Web Audio never block the caller.
      return false;
    }
  }

  private get running() {
    return !!this.ctx && !this.disposed &&
      (this.ctx.state === 'running' || 'startRendering' in this.ctx);
  }

  get ready() {
    return this.running && this.buffers.size === ids.length;
  }

  private get audible() {
    const p = this.prefs;
    return this.running && !!this.mixer && this.visible && this.owned &&
      !p.sfxMuted && !p.masterMuted && p.masterVolume > 0 && p.sfxVolume > 0;
  }

  get preferences(): Readonly<AudioPreferences> {
    return { ...this.prefs };
  }

  setPreferences(patch: Partial<AudioPreferences>, persist = true) {
    if (this.disposed) return;
    this.prefs = normalize(patch, this.prefs);
    if (persist) savePreferences(this.prefs);
    this.mixer?.setLevels(this.prefs);
    if (!this.audible) this.silence(0.025);
    else this.reconcileRig();
  }

  setOwned(owned: boolean) {
    if (this.disposed || this.owned === owned) return;
    this.owned = owned;
    if (!owned) this.stopAll();
    else this.reconcileRig();
  }

  setVisible(foreground: boolean) {
    if (this.disposed || foreground === this.visible) return;
    this.visible = foreground;
    clearTimeout(this.suspendTimer);
    const ctx = this.ctx;
    if (!foreground) {
      this.silence(0.04);
      if (ctx && !('startRendering' in ctx)) {
        this.suspendTimer = setTimeout(() => {
          void ctx.suspend().catch(() => {});
        }, 55);
      }
    } else if (ctx && !('startRendering' in ctx)) {
      void ctx.resume().then(() => this.reconcileRig()).catch(() => {});
    }
  }

  private holdEpoch = 0;
  get holdGeneration() { return this.holdEpoch; }

  private silence(fade: number) {
    this.holdEpoch++;
    this.sync.invalidate();
    this.holdStart = undefined;
    this.coastUntil = 0;
    this.mixer?.stopAll(fade);
  }

  stopAll() {
    this.passive = false;
    this.silence(0.025);
  }

  private play(id: SoundId, offsetDb = 0, delay = 0) {
    if (!this.audible) return false;
    const tone = variation(id, this.random);
    return this.mixer!.play(this.buffers.get(id), {
      id, pitch: tone.pitch, offsetDb: tone.offsetDb + offsetDb,
    }, delay);
  }

  cue(id: Cue) {
    this.play(id);
  }

  /** Isolated asset inspection. Application callers use the event methods. */
  audition(id: SoundId) {
    if (this.mixer?.loops.includes(id)) {
      if (id === 'drill_loop' && this.holdStart !== undefined) this.endHold(false);
      else if (id === 'passive_rig') this.setPassive(false);
      else this.mixer.stop(id);
    } else if (this.audible && id === 'passive_rig') {
      this.setPassive(true);
    } else if (this.audible) {
      this.mixer!.play(this.buffers.get(id), { id, pitch: 0, offsetDb: 0 });
    }
  }

  private get heldSeconds() {
    return this.holdStart === undefined ? 0 : this.ctx!.currentTime - this.holdStart;
  }

  acceptedDig() {
    if (!this.audible) return;
    if (this.holdStart === undefined) this.mixer!.duckPassive('tap');
    for (const hit of this.drilling(this.heldSeconds)) {
      // A failed decode or a dropped hit must not break the audible
      // no-repeat rule. Variants in each family share the same tone ranges.
      const family = hit.id.slice(0, -2);
      const last = this.lastHit.get(family);
      if (last === hit.id || !this.buffers.has(hit.id)) {
        const replacement = ids.find(id => id.startsWith(family) && id !== last && this.buffers.has(id));
        if (!replacement) {
          this.mixer!.drop(hit.id, 'no alternate');
          continue;
        }
        hit.id = replacement;
      }
      if (this.mixer!.play(this.buffers.get(hit.id), hit)) this.lastHit.set(family, hit.id);
    }
  }

  startHold() {
    if (!this.audible) return false;
    if (this.holdStart !== undefined) return true;
    this.holdStart = this.ctx!.currentTime;
    const returning = this.holdStart < this.coastUntil;
    if (returning) {
      this.mixer!.stop('drill_stop_01', 0.01);
      this.mixer!.stop('drill_stop_02', 0.01);
    }
    this.mixer!.duckPassive('hold');
    this.motorAt = this.holdStart + (!returning && this.play('drill_start') ? 0.29 : 0);
    this.reconcileMotor();
    return true;
  }

  private reconcileMotor() {
    if (this.options.motorHandoff) {
      if (!this.audible) return;
      const manual = this.holdStart !== undefined && this.buffers.has('drill_loop');
      const id = manual ? 'drill_loop' : this.passive && this.buffers.has('passive_rig') ? 'passive_rig' : undefined;
      this.mixer!.switchMotor(id, id && this.buffers.get(id), manual ? Math.max(0, this.motorAt - this.ctx!.currentTime) : 0);
      return;
    }
    if (this.holdStart === undefined || !this.audible || !this.buffers.has('drill_loop')) return;
    if (!this.mixer!.loops.includes('drill_loop')) {
      this.play('drill_loop', 0, Math.max(0, this.motorAt - this.ctx!.currentTime));
    }
  }

  endHold(coast = true) {
    if (this.holdStart === undefined) return;
    this.holdStart = undefined;
    this.mixer!.stop('drill_start');
    if (this.options.motorHandoff) {
      this.coastUntil = coast ? this.ctx!.currentTime + 0.4 : 0;
      this.reconcileMotor();
    } else this.mixer!.stop('drill_loop');
    this.mixer!.duckPassive('idle');
    if (coast) this.play(this.nextStop());
  }

  setPassive(active: boolean) {
    this.passive = active && this.owned && !this.disposed;
    this.reconcileRig();
  }

  private reconcileRig() {
    if (this.options.motorHandoff) return this.reconcileMotor();
    if (!this.passive) this.mixer?.stop('passive_rig');
    else if (this.audible && this.buffers.has('passive_rig') && !this.mixer!.loops.includes('passive_rig')) {
      this.play('passive_rig');
    }
  }

  orePickup() {
    if (!this.audible || this.ctx!.currentTime < this.oreReady) return;
    if (this.play(this.nextOre())) {
      this.oreReady = this.ctx!.currentTime + (this.holdStart === undefined ? 0.25 : 1.2 + this.random() * 0.6);
    }
  }

  beginSync(trigger: SyncTrigger) {
    const token = this.sync.begin(trigger);
    if (!this.audible) this.sync.invalidate();
    return token;
  }

  finishSync(token: SyncOperation, outcome: SyncOutcome) {
    const cue = this.sync.finish(token, outcome);
    if (cue) this.play(cue.id, cue.offsetDb);
  }

  connectionRestored() {
    this.play('connection_restored');
  }

  diagnostics() {
    const mixer = this.mixer;
    let bytes = 0;
    for (const b of this.buffers.values()) bytes += b.length * b.numberOfChannels * 4;
    return {
      state: this.disposed ? 'closed' : this.ctx?.state ?? 'locked',
      sampleRate: this.ctx?.sampleRate ?? 0,
      voices: mixer?.voices ?? 0, loops: mixer?.loops ?? [], transfer: mixer?.transfer,
      played: mixer?.played ?? 0, dropped: mixer?.dropped ?? 0,
      events: mixer?.events.slice() ?? [], fatigue: fatigue(this.heldSeconds),
      cached: this.buffers.size, bytes, failed: [...this.failed],
    };
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    clearTimeout(this.suspendTimer);
    this.abort.abort();
    this.sync.invalidate();
    this.holdStart = undefined;
    this.mixer?.dispose();
    this.mixer = undefined;
    this.buffers.clear();
    this.failed.clear();
    this.loading.clear();
    const ctx = this.ctx;
    this.ctx = undefined;
    if (ctx && 'close' in ctx && ctx.state !== 'closed') await ctx.close().catch(() => {});
  }
}
