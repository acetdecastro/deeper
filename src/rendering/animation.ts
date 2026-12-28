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
  events?: { frame: number; name: string; x?: number; y?: number }[];
  attachments?: Record<string, number[] | undefined>[];
  visibleBounds?: number[][];
  reducedMotionFrame?: number;
}

export function assetPath(path: string) {
  const parts = path.split('/');
  if (parts.some((p) => !/^[a-zA-Z0-9_-][a-zA-Z0-9 _.\-]*$/.test(p)) || !/\.(png|svg)$/.test(path))
    throw Error('Unsafe asset path');
  return parts.map(encodeURIComponent).join('/');
}

export function registerClip(clip: Clip) {
  const {
    frameCount: count,
    frameDurationMs: durations,
    loop,
    frameWidth: w,
    frameHeight: h,
  } = clip;
  assetPath(clip.file);
  const valid = (v: number, max: number) => Number.isSafeInteger(v) && v >= 0 && v <= max;
  const point = (x: number, y: number) => valid(x, w) && valid(y, h);
  if (
    !clip.id ||
    typeof loop !== 'boolean' ||
    ![count, w, h].every((n) => valid(n, 8192) && n > 0) ||
    !Array.isArray(durations) ||
    durations.length !== count ||
    durations.some((d) => !valid(d, 60000) || !d) ||
    !point(clip.pivot.x, clip.pivot.y) ||
    !valid(clip.reducedMotionFrame ?? 0, count - 1) ||
    clip.events?.some(
      (e) =>
        !valid(e.frame, count - 1) ||
        !e.name ||
        ((e.x !== undefined || e.y !== undefined) && !point(e.x!, e.y!)),
    ) ||
    (clip.attachments &&
      (clip.attachments.length !== count ||
        clip.attachments.some((a) =>
          Object.values(a).some((p) => !p || p.length !== 2 || !point(p[0], p[1])),
        ))) ||
    (clip.visibleBounds &&
      (clip.visibleBounds.length !== count ||
        clip.visibleBounds.some(
          (b) =>
            b.length !== 4 ||
            !point(b[0], b[1]) ||
            !point(b[2], b[3]) ||
            b[0] >= b[2] ||
            b[1] >= b[3],
        )))
  )
    throw Error('Invalid sprite metadata for ' + clip.id);
  let length = 0;
  const starts = durations.map((ms) => {
    const start = length;
    length += ms;
    return start;
  });
  function crossed(frame: number, from: number, to: number) {
    const start = starts[frame];
    const cycle = loop ? Math.floor((to - start) / length) : 0;
    const time = start + cycle * length;
    return cycle >= 0 && time > from && time <= to;
  }
  return {
    ...clip,
    length,
    crossed,
    complete: (ms: number) => !loop && ms >= length,
    frame(ms: number, reduced = false) {
      if (reduced) return clip.reducedMotionFrame ?? 0;
      if (ms <= 0) return 0;
      const t = loop ? ms % length : ms;
      for (let i = 1; i < count; i++) if (t < starts[i]) return i - 1;
      return count - 1;
    },
    eventsBetween(from: number, to: number) {
      return clip.events?.filter((e) => crossed(e.frame, from, to)) ?? [];
    },
  };
}
