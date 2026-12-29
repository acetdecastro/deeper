import { manifest, type SoundId } from './assets';
import type { Hit } from './drilling';
import type { AudioPreferences } from './preferences';

export const linear = (db: number) => 10 ** (db / 20);

interface Voice {
  id: SoundId;
  source: AudioBufferSourceNode;
  envelope: GainNode;
  nodes: AudioNode[];
  start: number;
  end: number;
}

interface Slot {
  current?: Voice;
  tail?: Voice;
}

export interface PlaybackEvent {
  id: SoundId;
  time: number;
  action: string;
  gainDb?: number;
}

function ramp(param: AudioParam, target: number, now: number, seconds: number) {
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now);
  else {
    const value = param.value;
    param.cancelScheduledValues(now);
    param.setValueAtTime(value, now);
  }
  param.linearRampToValueAtTime(target, now + seconds);
}

export class Mixer {
  private readonly dynamic: Slot[] = Array.from({ length: 8 }, () => ({}));
  private readonly motor: Slot = {};
  private readonly rig: Slot = {};
  private readonly slots = [...this.dynamic, this.motor, this.rig];
  private readonly last = new Map<SoundId, number>();
  private readonly passive: GainNode;
  private readonly sfx: GainNode;
  private readonly master: GainNode;
  private readonly compressor: DynamicsCompressorNode;
  private readonly trim: GainNode;
  readonly events: PlaybackEvent[] = [];
  played = 0;
  dropped = 0;

  constructor(private readonly ctx: BaseAudioContext, prefs: AudioPreferences) {
    this.passive = ctx.createGain();
    this.sfx = ctx.createGain();
    this.master = ctx.createGain();
    this.sfx.gain.value = prefs.sfxMuted ? 0 : prefs.sfxVolume;
    this.master.gain.value = prefs.masterMuted ? 0 : prefs.masterVolume;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -6;
    this.compressor.knee.value = 6;
    this.compressor.ratio.value = 3;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.12;
    this.trim = ctx.createGain();
    // Fixed output headroom, separate from the unity user buses. See
    // scripts/audio/render.mjs for measured peaks under voice pressure.
    this.trim.gain.value = 0.67;
    this.passive.connect(this.sfx).connect(this.master).connect(this.compressor)
      .connect(this.trim).connect(ctx.destination);
  }

  setLevels(prefs: AudioPreferences) {
    ramp(this.master.gain, prefs.masterMuted ? 0 : prefs.masterVolume, this.ctx.currentTime, 0.025);
    ramp(this.sfx.gain, prefs.sfxMuted ? 0 : prefs.sfxVolume, this.ctx.currentTime, 0.025);
  }

  duckPassive(mode: 'hold' | 'tap' | 'idle') {
    const now = this.ctx.currentTime;
    const gain = this.passive.gain;
    ramp(gain, mode === 'idle' ? 1 : linear(-4), now, mode === 'idle' ? 0.35 : 0.07);
    if (mode === 'tap') gain.setValueAtTime(linear(-4), now + 0.32).linearRampToValueAtTime(1, now + 0.65);
  }

  private release(slot: Slot, voice: Voice) {
    voice.source.onended = null;
    for (const node of voice.nodes) node.disconnect();
    if (slot.current === voice) slot.current = undefined;
    if (slot.tail === voice) slot.tail = undefined;
  }

  // A replacement may be scheduled while a slot fades, but cannot start
  // before its predecessor stops. Cancel a still pending start immediately.
  private retire(slot: Slot, fade: number) {
    const voice = slot.current;
    if (!voice) return;
    const now = this.ctx.currentTime;
    if (voice.start >= now || !fade) {
      voice.source.stop(now);
      this.release(slot, voice);
      return;
    }
    if (slot.tail) this.release(slot, slot.tail);
    voice.end = Math.min(voice.end, now + fade);
    ramp(voice.envelope.gain, 0, now, voice.end - now);
    voice.source.stop(voice.end);
    slot.tail = voice;
    slot.current = undefined;
  }

  private allocate(id: SoundId) {
    if (id === 'drill_loop') return this.motor;
    if (id === 'passive_rig') return this.rig;
    const vacant = this.dynamic.find(s => !s.current && !s.tail) ?? this.dynamic.find(s => !s.current);
    if (vacant) return vacant;
    let priority = manifest[id].priority;
    let victim: Slot | undefined;
    for (const slot of this.dynamic) {
      const candidate = manifest[slot.current!.id].priority;
      if (candidate < priority) {
        victim = slot;
        priority = candidate;
      }
    }
    if (victim) {
      this.drop(victim.current!.id, 'retired');
      this.retire(victim, 0.004);
    }
    return victim;
  }

  private log(event: PlaybackEvent) {
    if (this.events.length === 64) this.events.shift();
    this.events.push(event);
  }

  drop(id: SoundId, action: string) {
    this.dropped++;
    this.log({ id, action, time: this.ctx.currentTime });
    return false;
  }

  play(buffer: AudioBuffer | undefined, { id, pitch, offsetDb, pan, softening }: Hit, delay = 0) {
    if (!buffer) return this.drop(id, 'unavailable');
    const asset = manifest[id];
    const now = this.ctx.currentTime;
    if (now - (this.last.get(id) ?? -Infinity) < asset.cooldownMs / 1000) {
      return this.drop(id, 'cooldown');
    }
    let count = 0;
    for (const slot of this.slots) {
      // onended can lag the audio clock, especially during offline rendering.
      if (slot.tail && slot.tail.end <= now) this.release(slot, slot.tail);
      if (slot.current && slot.current.end <= now) this.release(slot, slot.current);
      if (slot.current?.id === id) count++;
    }
    if (count >= asset.maxVoices) return this.drop(id, 'busy');
    const slot = this.allocate(id);
    if (!slot) return this.drop(id, 'priority');

    const start = Math.max(now + delay, slot.tail?.end ?? 0);
    const gainDb = asset.gainDb + offsetDb;
    const nodes: AudioNode[] = [];
    try {
      const source = this.ctx.createBufferSource();
      const envelope = this.ctx.createGain();
      nodes.push(source, envelope);
      source.buffer = buffer;
      source.loop = asset.loop;
      source.playbackRate.value = 2 ** (pitch / 12);
      if (asset.loop) {
        source.loopStart = asset.loopStart!;
        source.loopEnd = asset.loopEnd!;
        envelope.gain.setValueAtTime(0, start).linearRampToValueAtTime(linear(gainDb), start + asset.fadeIn);
      } else {
        // The supplied one-shots already carry their attack and release.
        envelope.gain.value = linear(gainDb);
      }
      if (softening) {
        const dry = this.ctx.createGain();
        const wet = this.ctx.createGain();
        const lowpass = this.ctx.createBiquadFilter();
        nodes.push(dry, wet, lowpass);
        dry.gain.value = 1 - softening;
        wet.gain.value = softening;
        lowpass.type = 'lowpass';
        lowpass.Q.value = -3;
        lowpass.frequency.value = 4600;
        source.connect(dry).connect(envelope);
        source.connect(lowpass).connect(wet).connect(envelope);
      } else source.connect(envelope);
      if (pan && this.ctx.createStereoPanner) {
        const panner = this.ctx.createStereoPanner();
        nodes.push(panner);
        panner.pan.value = pan;
        envelope.connect(panner).connect(this.sfx);
      } else envelope.connect(id === 'passive_rig' ? this.passive : this.sfx);
      const end = asset.loop ? Infinity : start + buffer.duration / source.playbackRate.value;
      const voice = { id, source, envelope, nodes, start, end };
      source.onended = () => this.release(slot, voice);
      source.start(start);
      slot.current = voice;
    } catch {
      for (const node of nodes) node.disconnect();
      return this.drop(id, 'start failed');
    }
    this.last.set(id, now);
    this.log({ id, action: 'play', time: start, gainDb });
    this.played++;
    return true;
  }

  stop(id: SoundId, fade = manifest[id].fadeOut) {
    for (const slot of this.slots) {
      if (slot.current?.id === id) this.retire(slot, fade);
    }
  }

  stopAll(fade: number) {
    for (const slot of this.slots) {
      if (slot.tail && slot.tail.end > this.ctx.currentTime + fade) {
        slot.tail.end = this.ctx.currentTime + fade;
        ramp(slot.tail.envelope.gain, 0, this.ctx.currentTime, fade);
        slot.tail.source.stop(slot.tail.end);
      }
      this.retire(slot, fade);
    }
    this.duckPassive('idle');
  }

  get loops() {
    return [this.motor, this.rig].flatMap(slot => slot.current ? [slot.current.id] : []);
  }

  get voices() {
    return this.slots.filter(s => s.current || s.tail).length;
  }

  dispose() {
    for (const slot of this.slots) {
      for (const voice of [slot.current, slot.tail]) {
        if (!voice) continue;
        voice.source.stop();
        this.release(slot, voice);
      }
    }
    for (const node of [this.passive, this.sfx, this.master, this.compressor, this.trim]) node.disconnect();
    this.events.length = 0;
    this.last.clear();
  }
}
