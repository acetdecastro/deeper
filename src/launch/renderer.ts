import { useGameStore } from '../stores/gameStore';
import { loadArt, textures, rig, clips } from '../rendering/assets';
import { atmosphere, carriage, crew, extension } from './draw';
import { layers } from './assembly.json';
import { decode, environment, scenery, shade, type Images } from './scenery';
import { duration, ease, exchange, pose, sample, type Layout } from './layout';

const lift = '05 - Lift and Transition Assets/';
const files = (folder: string, names: string[]) =>
  names.map((id) => ({ id, path: folder + 'deeper-launch-' + id + '-v01.png' }));
const transition = files(lift, ['shaft-rail', 'lift-slider', 'rock-occlusion']);
const props = [
  ...layers,
  ...files('03 - Shared Environment Assets/', ['cable-car', 'shaft-light', 'optical-level']),
  ...files('04 - Ambient Animations/', ['mist', 'warm-pool', 'glint', 'grit', 'red-beacon']),
];

export function mountLaunch(canvas: HTMLCanvasElement, controls: HTMLElement, finish: () => void) {
  const c = canvas.getContext('2d')!;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const images: Images = new Map();
  const drawCarriage = carriage();
  let stopped = false,
    frame = 0,
    elapsed = 0,
    last = 0,
    start: number | undefined,
    covered = false;
  let l: Layout,
    back: HTMLCanvasElement | undefined,
    contrast: HTMLCanvasElement,
    source: ImageData | undefined;
  let family: boolean | undefined;
  const required = [
    ...rig.layers.filter((a) => !a.glow).map((a) => a.id),
    ...[...clips.keys()].filter((k) => k.startsWith('pilot.')),
  ];
  const art = loadArt(schedule);
  art.miners(48);
  art.environment('lift');
  function schedule() {
    if (!stopped && !frame && !document.hidden) frame = requestAnimationFrame(render);
  }
  async function load({ path, id }: { path: string; id: string }) {
    try {
      const image = await decode(path);
      if (!stopped) {
        images.set(id, image);
        schedule();
      }
    } catch {
      /* Optional artwork degrades independently. */
    }
  }
  props.forEach(load);
  let prepared = false;
  function prepare() {
    if (prepared || stopped) return;
    prepared = true;
    transition.forEach(load);
    for (const id in textures) art.environment(id);
    art.miners(32);
  }
  function resize(next: Layout) {
    l = next;
    canvas.width = l.w;
    canvas.height = l.h;
    c.imageSmoothingEnabled = false;
    contrast = shade(l);
    if (l.portrait !== family) {
      family = l.portrait;
      back = source = undefined;
      environment(family)
        .then((data) => {
          if (stopped || next.portrait !== family) return;
          source = data;
          back = scenery(l, data);
          schedule();
        })
        .catch(() => {
          /* CSS fallback and guest action remain available. */
        });
    } else if (source) back = scenery(l, source);
    schedule();
  }
  function end() {
    stopped = true;
    finish();
  }
  function render(now: number) {
    frame = 0;
    if (stopped || !l || document.hidden) return;
    const entering = start !== undefined,
      still = motion.matches;
    if (still) elapsed = 0;
    if (!entering && !still && last) elapsed += Math.min(64, now - last);
    last = now;
    const t = entering ? sample(Math.max(0, now - start!), covered) : -1;
    const steel = layers.every((part) => !part.diagnostic || images.has(part.id));
    const ready =
      back &&
      steel &&
      transition.every((part) => images.has(part.id)) &&
      required.every((id) => art.has(id));
    const hydrated = entering && useGameStore.getState().hydrated;
    // Do not reveal the destination until gameplay can paint. Recovery dialogs
    // and the independent watchdog remain reachable on storage failure.
    if (entering && !hydrated && t >= exchange && !document.querySelector('.tab-notice')) {
      schedule();
      return;
    }
    if (entering && (still || !ready)) {
      // Allow the destination to paint even on a direct cut.
      if (!hydrated && !document.querySelector('.tab-notice')) {
        schedule();
        return;
      }
      if (!covered) {
        covered = true;
        schedule();
        return;
      }
      end();
      return;
    }
    if (t >= duration) {
      end();
      return;
    }
    c.clearRect(0, 0, l.w, l.h);
    const { w, h, deck, width, u, cx } = l;
    if (t < exchange) {
      const p = pose(t, h, deck, width);
      controls.style.opacity = String(p.controls);
      if (back) {
        if (p.pan) {
          extension(c, l, art, ease((t - 350) / 150));
          const height = h - p.pan,
            rows = Math.min(p.pan, Math.round(0.156 * h));
          c.drawImage(back, 0, p.pan, w, height - rows, 0, 0, w, height - rows);
          for (let i = 1; i <= rows; i++) {
            c.globalAlpha = ease(i / rows);
            c.drawImage(back, 0, h - i, w, 1, 0, height - i, w, 1);
          }
          c.globalAlpha = 1;
        } else c.drawImage(back, 0, 0);
        c.save();
        c.translate(0, -p.pan);
        const light = images.get('shaft-light');
        if (light)
          c.drawImage(
            light,
            cx - Math.round(71 * u),
            deck - Math.round(2 * u),
            Math.round(light.width * u),
            Math.round(light.height * u),
          );
        atmosphere(c, l, art, images, still ? 0 : elapsed, still);
        c.globalAlpha = p.controls;
        c.drawImage(contrast, 0, 0);
        c.globalAlpha = 1;
        crew(c, l, art, images, still ? 0 : elapsed);
        c.restore();
        if (steel) drawCarriage(c, l, art, images, elapsed, t);
      }
    } else {
      covered = true;
      controls.style.opacity = '0';
      canvas.style.background = 'transparent';
    }
    if (t >= 500) {
      const { rockW, rockH } = l;
      c.drawImage(
        images.get('rock-occlusion')!,
        Math.floor((w - rockW) / 2),
        Math.round(h - ((h + rockH) * (t - 500)) / 100),
        rockW,
        rockH,
      );
    }
    if (!prepared) requestAnimationFrame(prepare);
    if (entering || !still) schedule();
  }
  function visible() {
    last = 0;
    if (document.hidden) {
      cancelAnimationFrame(frame);
      frame = 0;
      if (start !== undefined) end();
    } else schedule();
  }
  motion.addEventListener('change', schedule);
  document.addEventListener('visibilitychange', visible);
  return {
    resize,
    enter() {
      start = performance.now();
      if (document.hidden) end();
      else schedule();
    },
    dispose() {
      stopped = true;
      cancelAnimationFrame(frame);
      images.clear();
      back = source = undefined;
      motion.removeEventListener('change', schedule);
      document.removeEventListener('visibilitychange', visible);
    },
  };
}
