// Batch 04A.4.3, V01.3. A is the original motor and B is the incoming
// motor for the whole transfer, including any number of reversals.
export type Motor = 'drill_loop' | 'passive_rig';

export interface Segment {
  from: number;
  to: 0 | 1;
  start: number;
  duration: number;
}

export function phaseAt(segment: Segment, time: number) {
  const { from, to, start, duration } = segment;
  const progress = Math.min(1, Math.max(0, (time - start) / duration));
  return from + (to - from) * progress;
}

export function segment(from: number, to: 0 | 1, start: number): Segment {
  return { from, to, start, duration: Math.max(0.015, Math.abs(to - from) * 0.080) };
}

function automate(param: AudioParam, now: number, move: Segment, incoming: boolean) {
  const curve = new Float32Array(64);
  for (let i = 0; i < curve.length; i++) {
    const phase = move.from + (move.to - move.from) * i / (curve.length - 1);
    curve[i] = incoming ? Math.sin(phase * Math.PI / 2) : Math.cos(phase * Math.PI / 2);
  }
  curve[curve.length - 1] = incoming ? move.to : 1 - move.to;
  let held = false;
  if (param.cancelAndHoldAtTime) {
    try {
      param.cancelAndHoldAtTime(now);
      held = true;
    } catch { /* Use the fallback timeline below. */ }
  }
  // AudioParam.value may still describe the previous render quantum.
  if (held) {
    param.setValueAtTime(curve[0], now);
    param.setValueCurveAtTime(curve, move.start, move.duration);
    return;
  }
  // In Chromium, cancelling an active value curve without hold can expose
  // its previous pin for a sample. Reproduce the same 64-point cosine/sine
  // interpolation with individually cancellable intervals instead. Finish
  // the interrupted interval exactly at the analytically known gain.
  param.cancelScheduledValues(now);
  param.linearRampToValueAtTime(curve[0], now);
  param.setValueAtTime(curve[0], now);
  param.setValueAtTime(curve[0], move.start);
  for (let i = 1; i < curve.length; i++) {
    param.linearRampToValueAtTime(curve[i], move.start + move.duration * i / (curve.length - 1));
  }
}

export class MotorHandoff {
  private move: Segment;

  constructor(readonly a: Motor, readonly b: Motor,
    private readonly gainA: AudioParam, private readonly gainB: AudioParam, now: number) {
    this.move = this.schedule(0, 1, now);
  }

  get target() { return this.move.to ? this.b : this.a; }
  get loser() { return this.move.to ? this.a : this.b; }
  get end() { return this.move.start + this.move.duration; }
  phase(now: number) { return phaseAt(this.move, now); }

  private schedule(from: number, to: 0 | 1, now: number) {
    // The sub-sample separation avoids colliding with the pin above.
    // Include it in both phase evaluation and settlement.
    const move = segment(from, to, now + 0.00001);
    automate(this.gainA, now, move, false);
    automate(this.gainB, now, move, true);
    return move;
  }

  request(target: Motor, now: number) {
    if (target === this.target) return false;
    this.move = this.schedule(this.phase(now), this.move.to ? 0 : 1, now);
    return true;
  }
}
