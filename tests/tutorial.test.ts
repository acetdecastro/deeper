import { afterEach, describe, expect, it, vi } from 'vitest';
import { UPGRADE_ORDER, UPGRADES } from '../src/game/config';
import { getUpgradeCost } from '../src/game/economy/upgrades';
import {
  advance,
  affordable,
  initialProgress,
  preference,
  tutorialKey,
} from '../src/tutorial/progress';

describe('Mole milestones', () => {
  it('requires a deliberate fresh entry, even when no preference is readable', () => {
    for (const raw of [null, '', 'false', '{"uid":"ignored"}', 'v2']) {
      expect(initialProgress(raw, false, false)).toBeNull();
      expect(initialProgress(raw, true, false)).toBe('dig');
      expect(initialProgress(raw, true, true)).toBeNull();
    }
  });

  for (const step of ['dig', 'workshop', 'world'] as const) {
    it(`resumes ${step} only outside an account checkpoint and accepts Skip`, () => {
      expect(initialProgress(step, false, false)).toBe(step);
      expect(initialProgress(step, false, true)).toBe('skipped');
      expect(advance(step, 'skip')).toBe('skipped');
    });
  }

  it('shares both terminal choices across sessions and checkpoint restores', () => {
    for (const choice of ['completed', 'skipped']) {
      expect(initialProgress(choice, true, false)).toBe(choice);
      expect(initialProgress(choice, false, true)).toBe(choice);
    }
  });

  it('ignores unrelated actions and never counts repeated digs twice', () => {
    expect(advance('dig', 'workshop')).toBe('dig');
    expect(advance('dig', 'dug')).toBe('workshop');
    expect(advance('workshop', 'dug')).toBe('workshop');
    expect(advance('workshop', 'world')).toBe('workshop');
    expect(advance('world', 'purchased')).toBe('world');
    expect(advance('world', 'dug')).toBe('world');
    expect(advance('world', 'world')).toBe('completed');
  });

  it('allows discovery, purchase or explicit acknowledgement, and replay without ore', () => {
    expect(advance('dig', 'next')).toBe('workshop');
    for (const action of ['workshop', 'purchased', 'next'] as const)
      expect(advance('workshop', action)).toBe('world');
    expect(advance('world', 'next')).toBe('completed');
  });

  it('respects the live prices and excludes maxed-out gear', () => {
    const max = {
      drillLevel: UPGRADES.drill.maxLevel,
      droneLevel: UPGRADES.drone.maxLevel,
      capacitorLevel: UPGRADES.capacitor.maxLevel,
    };
    expect(affordable({ ...max, ore: Number.MAX_SAFE_INTEGER })).toBe(false);
    for (const id of UPGRADE_ORDER) {
      const only = { ...max, [id + 'Level']: 1 };
      const cost = getUpgradeCost(id, 1)!;
      expect(affordable({ ...only, ore: cost - 1 })).toBe(false);
      expect(affordable({ ...only, ore: cost })).toBe(true);
    }
  });
});

describe('Browser UI preference', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps a separate, scalar preference and re-reads after a handoff', () => {
    const getItem = vi.fn().mockReturnValue('world');
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { getItem, setItem });
    const prefs = preference();
    expect(prefs.read()).toBe('world');
    prefs.write('completed');
    expect(setItem.mock.calls).toEqual([[tutorialKey, 'completed']]);
    getItem.mockReturnValue('skipped');
    expect(prefs.read()).toBe('skipped');
  });

  for (const mode of ['getItem', 'setItem']) {
    it(`retains the session choice when ${mode} throws`, () => {
      const denied = vi.fn(() => {
        throw new Error('Storage denied');
      });
      vi.stubGlobal('localStorage', { getItem: () => null, [mode]: denied });
      const prefs = preference();
      expect(prefs.read()).toBeNull();
      prefs.write('dig');
      prefs.write('skipped');
      expect(prefs.read()).toBe('skipped');
      expect(denied).toHaveBeenCalledOnce();
    });
  }
});
