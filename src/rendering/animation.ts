export interface Point {
  x: number;
  y: number;
}
export interface Clip {
  id: string;
  file: string;
  frameWidth: number;
  frameHeight: number;
  frameCount: number;
  frameDurationMs: number[];
  loop: boolean;
  pivot: Point;
  events?: { frame: number; name: string }[];
}

export function registerClip(clip: Clip) {
  const { frameCount, frameDurationMs: durations, loop } = clip;
  if (
    !Number.isInteger(frameCount) ||
    frameCount < 1 ||
    durations.length !== frameCount ||
    durations.some((ms) => !Number.isFinite(ms) || ms <= 0)
  ) {
    throw new Error('Invalid frame timings for ' + clip.id);
  }
  let length = 0;
  const starts = durations.map((ms) => {
    const start = length;
    length += ms;
    return start;
  });
  return {
    ...clip,
    complete: (ms: number) => !loop && ms >= length,
    frame(ms: number, reduced = false) {
      if (reduced || ms <= 0) return 0;
      const t = loop ? ms % length : ms;
      for (let i = 1; i < frameCount; i++) if (t < starts[i]) return i - 1;
      return frameCount - 1;
    },
    // Report crossings in (from, to], coalescing missed cycles after a stall.
    eventsBetween(from: number, to: number) {
      return (
        clip.events?.filter(({ frame }) => {
          const start = starts[frame];
          const cycle = loop ? Math.floor((to - start) / length) : 0;
          return cycle >= 0 && start + cycle * length > from && start + cycle * length <= to;
        }) ?? []
      );
    },
  };
}
