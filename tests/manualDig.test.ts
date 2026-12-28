import { afterEach, expect, it, vi } from 'vitest';
import { createDigHold, createDigLimiter } from '../src/game/manualDig';
import { useGameStore } from '../src/stores/gameStore';

afterEach(() => vi.useRealTimers());

it('limits bursts, ignores clock rollback and caps inactive refill', () => {
  const take = createDigLimiter();
  expect([take(0), take(0), take(0), take(0)]).toEqual([true, true, true, false]);
  expect(take(100)).toBe(false);
  expect(take(0)).toBe(false);
  expect(take(150)).toBe(false);
  expect(take(1000 / 6)).toBe(true);
  expect(Array.from({ length: 4 }, () => take(86400000))).toEqual([true, true, true, false]);
});

it('allows six taps per second after the initial burst', () => {
  const take = createDigLimiter();
  let count = 0;
  for (let ms = 0; ms <= 60000; ms++) if (take(ms)) count++;
  expect(count).toBe(363);
});

it('shares one hold, ignores repeat activations and stops on release or cancellation', () => {
  vi.useFakeTimers();
  const dig = vi.fn();
  const hold = createDigHold(dig);
  hold.start(1);
  hold.start(2);
  hold.start('Enter');
  hold.click();
  expect(dig).toHaveBeenCalledTimes(1);
  hold.stop(2);
  vi.advanceTimersByTime(1000);
  expect(dig).toHaveBeenCalledTimes(6);
  hold.stop(1);
  vi.advanceTimersByTime(1000);
  expect(dig).toHaveBeenCalledTimes(6);
  hold.start(' ');
  hold.stop();
  vi.advanceTimersByTime(5000);
  expect(dig).toHaveBeenCalledTimes(7);
  expect(vi.getTimerCount()).toBe(0);
});

it('rejects excess store actions without changing rewards or limiting drones', () => {
  vi.useFakeTimers();
  useGameStore.setState({ ore: 0, pendingRawPower: 0, drillLevel: 2, droneLevel: 5 });
  const { dig, tick } = useGameStore.getState();
  const feedback = Array.from({ length: 100 }, () => dig());
  expect(feedback.filter(ore => ore > 0)).toEqual([3, 3, 3]);
  vi.advanceTimersByTime(1000);
  useGameStore.setState({ isSecondaryTab: true });
  expect(dig()).toBe(0);
  useGameStore.setState({ isSecondaryTab: false });
  expect(useGameStore.getState()).toMatchObject({ ore: 9, pendingRawPower: 9 });
  tick(2);
  expect(useGameStore.getState()).toMatchObject({ ore: 19, pendingRawPower: 19 });
});
