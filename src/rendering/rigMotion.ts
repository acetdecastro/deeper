import { Pilot } from './characterAnimations';
import { manual, hold, passive, release, poses } from './rig.json';

const cycle = passive.recoilCycle;
const braking = release.drillDecelerationFpsSteps;
const stepMs = release.durationMs / (braking.length - 1);
const brakingDistance = coast(release.durationMs, 0);

// Integrate the piecewise linear rate curve, including fractional steps.
function coast(ms: number, floor: number) {
  let distance = 0;
  for (let i = 1; i < braking.length && ms > 0; i++, ms -= stepMs) {
    const start = Math.max(floor, braking[i - 1]);
    const end = Math.max(floor, braking[i]);
    const t = Math.min(1, ms / stepMs);
    distance += ((start + ((end - start) * t) / 2) * t * stepMs) / 1000;
  }
  return distance;
}

export function hydraulicFrame(dy: number) {
  // Halfway between poses, choose the higher displacement consistently.
  return poses.indexOf(2 * Math.round(dy / 2));
}

export class RigMotion {
  readonly pilot = new Pilot();
  phase = 0;
  dy = 0;
  track = 0;
  glow = 0;
  private holding = false;
  private recovery = Infinity;
  private releasePhase = 0;
  private autoTime = 0;

  get bit() {
    return Math.floor(this.phase);
  }
  get hydraulic() {
    return hydraulicFrame(this.dy);
  }

  accept() {
    // Timers and RAF can straddle a cycle boundary. Keep the sub-frame
    // remainder only until the next contact, never replay missed impulses.
    this.holding = this.pilot.digging || this.recovery < manual.contactEventMs;
    this.pilot.accept(true);
    if (this.recovery < manual.contactEventMs) this.pilot.elapsed = this.recovery;
    this.autoTime = 0;
    this.recovery = Infinity;
  }

  private recoil(keys: typeof manual.recoilKeyframes | typeof release.recoilRecovery, ms: number) {
    let index = 0;
    while (index + 1 < keys.length && ms >= keys[index + 1].tMs) index++;
    const a = keys[index];
    const b = keys[index + 1] ?? a;
    const t = a === b ? 0 : (ms - a.tMs) / (b.tMs - a.tMs);
    this.dy = Math.round(a.dySource + (b.dySource - a.dySource) * t);
    if ('trackFrame' in a && 'glowAlpha' in b) {
      this.track = a.trackFrame;
      this.glow = a.glowAlpha + (b.glowAlpha - a.glowAlpha) * t;
    }
  }

  // The pilot's 167 ms clock carries the frame remainder and coalesces bursts.
  // Only accepted actions can start a stroke. Contact is a one-frame output.
  advance(ms: number, auto: boolean, reduced: boolean) {
    this.dy = this.track = this.glow = 0;
    if (reduced) {
      this.phase = this.autoTime = 0;
      this.recovery = Infinity;
      this.holding = false;
      this.pilot.reset();
      return;
    }
    const digging = this.pilot.digging;
    const contact = this.pilot.advance(ms);
    if (digging) {
      const stroke = this.holding ? hold : manual;
      const tail = this.pilot.digging ? 0 : this.pilot.elapsed;
      this.phase = (this.phase + ((ms - tail) * stroke.drillFps) / 1000) % 12;
      if (this.pilot.digging) {
        this.recoil(stroke.recoilKeyframes, this.pilot.elapsed);
        return contact ? 'manual' : undefined;
      }
      this.recovery = 0;
      this.releasePhase = this.phase;
      ms = tail;
    }
    if (this.recovery < release.durationMs) {
      const dt = Math.min(ms, release.durationMs - this.recovery);
      this.recovery += dt;
      ms -= dt;
      const t = this.recovery / release.durationMs;
      if (auto) {
        // The first drone can be bought during recovery. Advance from the
        // displayed phase instead of recalculating the entire stroke.
        const delta =
          coast(this.recovery, passive.drillFps) - coast(this.recovery - dt, passive.drillFps);
        this.phase = (this.phase + delta) % 12;
      } else {
        // A fixed-duration stop must also land on cell zero. Distribute the
        // forward alignment over recovery instead of jumping at the end.
        const remaining = (12 - this.releasePhase) % 12;
        const travel = coast(this.recovery, 0);
        const distance =
          Math.min(1, remaining / brakingDistance) * travel +
          Math.max(0, remaining - brakingDistance) * t;
        this.phase = t === 1 ? 0 : (this.releasePhase + distance) % 12;
      }
      if (t < 1) {
        // A single tap already contains its own rebound.
        if (this.holding) this.recoil(release.recoilRecovery, this.recovery);
        const start = this.holding ? hold.recoilKeyframes.at(-1)!.glowAlpha : 0;
        this.glow = start * (1 - t) + (auto ? passive.glowAlpha * t : 0);
        return;
      }
    }
    if (!auto) return;
    this.phase = (this.phase + (ms * passive.drillFps) / 1000) % 12;
    const half = cycle.periodMs / 2;
    const before = this.autoTime;
    this.autoTime = (before + ms) % cycle.periodMs;
    this.dy = Math.round(cycle.sequenceDySource[1] * (1 - Math.abs(this.autoTime / half - 1)));
    this.glow = passive.glowAlpha;
    if (before < half && this.autoTime >= half) return 'passive';
  }
}
