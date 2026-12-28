import { clips } from './assets';
import type { ActivityEvent } from '../services/community';

const idle = clips.get('pilot.idle')!;
const blink = clips.get('pilot.blink')!;
const dig = clips.get('pilot.dig')!;
const celebrate = clips.get('pilot.celebrate')!;
const contact = dig.events!.find((e) => e.name === 'dig-contact')!;

export class Pilot {
  clip = idle;
  elapsed = 0;
  private nextBlink = 3000 + Math.random() * 4000;
  private pending = false;
  private celebrating = false;

  reset() {
    this.pending = this.celebrating = false;
    this.enter(idle);
  }

  get digging() {
    return this.clip === dig;
  }

  accept(interruptCelebration = false) {
    if (interruptCelebration && this.clip === celebrate) {
      this.celebrating = true;
      this.enter(dig);
      return;
    }
    if (this.clip === dig || this.clip === celebrate) this.pending = true;
    else this.enter(dig);
  }

  celebrate() {
    if (this.clip === dig) this.celebrating = true;
    else if (this.clip !== celebrate) this.enter(celebrate);
  }

  private enter(clip: typeof idle, elapsed = 0) {
    this.clip = clip;
    this.elapsed = elapsed;
  }

  // One outstanding visual cycle at most. Carry the sub-frame remainder
  // across a wrap so repeated accepted actions don't rewind the pose.
  advance(ms: number) {
    const from = this.elapsed;
    this.elapsed += ms;
    if (this.clip === idle) {
      this.nextBlink -= ms;
      if (this.elapsed >= idle.length) {
        this.elapsed %= idle.length;
        if (this.nextBlink <= 0) {
          this.nextBlink = 3000 + Math.random() * 4000;
          this.enter(blink, this.elapsed);
        }
      }
      return false;
    }
    const hit =
      this.clip === dig && dig.crossed(contact.frame, from, Math.min(this.elapsed, dig.length));
    if (this.elapsed < this.clip.length) return hit;
    const remainder = this.elapsed - this.clip.length;
    if (this.celebrating && !this.pending) {
      this.celebrating = false;
      this.enter(celebrate, remainder);
    } else if (this.pending) {
      this.pending = false;
      this.enter(dig, remainder);
      return hit || dig.crossed(contact.frame, -1, remainder);
    } else this.enter(idle, remainder);
    return hit;
  }
}

type Contributor = Pick<ActivityEvent, 'publicPlayerId' | 'displayName'>;
export function ledgeNames(previous: (Contributor | undefined)[], recent: Contributor[]) {
  // Keep each contributor on the same side while they remain in the snapshot.
  const keep = previous.map((p) => recent.find((r) => r.publicPlayerId === p?.publicPlayerId));
  for (let i = 0; i < 2; i++)
    keep[i] ??= recent.find((r) => !keep.some((p) => p?.publicPlayerId === r.publicPlayerId));
  return keep;
}

export function mirrorX(x: number, width: number, flip: boolean) {
  return flip ? width - x : x;
}

const routine = [
  'mine',
  'mine',
  'mine',
  'idle',
  'wave',
  'idle',
  'mine',
  'mine',
  'mine',
  'mine',
  'idle',
  'rest',
  'idle',
];
export class Miner {
  private index = 0;
  private size = 32;
  clip = clips.get('miner.mine.32')!;
  constructor(
    public elapsed: number,
    readonly rate: number,
  ) {}
  resize(size: number) {
    this.size = size;
    this.clip = clips.get('miner.' + routine[this.index] + '.' + size)!;
  }
  advance(ms: number) {
    const from = this.elapsed;
    this.elapsed += ms * this.rate;
    const event = this.clip.events?.[0];
    const hit = event && this.clip.crossed(event.frame, from, this.elapsed);
    if (this.elapsed >= this.clip.length) {
      this.elapsed -= this.clip.length;
      this.index = (this.index + 1) % routine.length;
      this.resize(this.size);
    }
    return hit ? event : undefined;
  }
}
