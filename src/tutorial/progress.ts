import { UPGRADE_ORDER } from '../game/config';
import { canPurchaseUpgrade } from '../game/economy/upgrades';
import type { EquipmentLevels } from '../game/types';

import { tutorialKey } from '../services/generation';
export { tutorialKey };
export type Lesson = 'dig' | 'workshop' | 'world';
export type Progress = Lesson | 'completed' | 'skipped' | null;
export type Action = 'dug' | 'purchased' | 'workshop' | 'world' | 'next' | 'skip';

export function lesson(value: Progress): value is Lesson {
  return value === 'dig' || value === 'workshop' || value === 'world';
}

// An absent preference alone never enrolls an existing save. A signed-out
// checkpoint retires an unfinished tour before a new miner can inherit it.
export function initialProgress(raw: string | null, fresh: boolean, checkpoint: boolean): Progress {
  if (raw === 'skipped' || raw === 'completed') return raw;
  if (raw === 'dig' || raw === 'workshop' || raw === 'world') return checkpoint ? 'skipped' : raw;
  return fresh && !checkpoint ? 'dig' : null;
}

export function advance(step: Lesson, action: Action): Progress {
  if (action === 'skip') return 'skipped';
  if (step === 'dig' && (action === 'dug' || action === 'next')) return 'workshop';
  if (step === 'workshop' && ['workshop', 'purchased', 'next'].includes(action)) return 'world';
  if (step === 'world' && (action === 'world' || action === 'next')) return 'completed';
  return step;
}

export function affordable(state: EquipmentLevels & { ore: number }) {
  return UPGRADE_ORDER.some((id) => canPurchaseUpgrade(state, id));
}

// Keep this fallback across owner remounts, but never use it as a game save.
export function preference() {
  let memory: Progress = null;
  let unavailable = false;
  return {
    read() {
      try {
        if (!unavailable) return localStorage.getItem(tutorialKey);
      } catch {
        unavailable = true;
      }
      return memory;
    },
    write(value: Progress) {
      if (!value) return;
      memory = value;
      try {
        if (!unavailable) localStorage.setItem(tutorialKey, value);
      } catch {
        unavailable = true;
      }
    },
  };
}
