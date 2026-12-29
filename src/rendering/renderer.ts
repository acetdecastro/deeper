import type { LayerId } from '../game/types';
import { rig, loadArt, environmentTextures } from './assets';
import { createScene, type Feedback, type LayerSelector } from './scene';
import { viewport, type Viewport } from './viewport';

function resolveLayerId(selector: LayerSelector): LayerId {
  const value = selector();
  return typeof value === 'boolean' ? (value ? 'crust' : 'core') : value;
}

export function mountRenderer(
  canvas: HTMLCanvasElement,
  drones: () => number,
  layerSelector: LayerSelector = () => 'core',
  cover: HTMLElement | null = null,
) {
  const c = canvas.getContext('2d');
  if (!c) return;
  const stage = canvas.parentElement!;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let frame: number | undefined;
  let previous: number | undefined;
  let view: Viewport | undefined;
  let disposed = false;
  let cinematic = false;
  let dirty = true;
  let paintedLayer: LayerId | undefined;
  const art = loadArt(invalidate);
  // Bind launch preloads strictly for the active geological layer so Crust
  // players never download Mantle assets on startup.
  if (cover) {
    const initialLayer = resolveLayerId(layerSelector);
    if (initialLayer === 'crust' || initialLayer === 'mantle') {
      for (const id in environmentTextures[initialLayer]) art.environment(id, initialLayer);
    }
    art.miners(32);
  }
  const scene = createScene(
    c,
    art,
    layerSelector,
    import.meta.env.DEV &&
      typeof location !== 'undefined' &&
      new URLSearchParams(location.search).has('unlit'),
  );

  function schedule() {
    if (!disposed && !document.hidden && frame === undefined) frame = requestAnimationFrame(render);
  }
  function invalidate() {
    dirty = true;
    if (cover) delete canvas.dataset.painted;
    schedule();
  }
  function render(now: number) {
    frame = undefined;
    if (disposed || document.hidden) return;
    if (cover && !cover.inert) {
      delete canvas.dataset.painted;
      cover = null;
      previous = undefined;
    }
    // A single destination frame is enough behind the opaque launch surface.
    // Resize, depth and asset invalidations can still replace that frame.
    if (cover && !dirty) {
      schedule();
      return;
    }
    const currentLayer = resolveLayerId(layerSelector);
    if (dirty) {
      dirty = false;
      const { clientWidth: w, clientHeight: h } = canvas;
      if (!w || !h) return;
      const next = viewport(
        w,
        h,
        devicePixelRatio,
        rig.canvas.width,
        rig.canvas.height,
        stage.clientWidth,
      );
      if (
        next.w !== view?.w ||
        next.h !== view.h ||
        next.visible !== view.visible ||
        next.width !== view.width ||
        next.height !== view.height
      ) {
        view = next;
        canvas.width = view.w;
        canvas.height = view.h;
        scene.resize(view);
      } else if (cover && paintedLayer === currentLayer) {
        // The first ResizeObserver delivery and font readiness can invalidate
        // an already complete frame without changing its camera or geology.
        canvas.dataset.painted = 'ready';
        schedule();
        return;
      } else scene.prepare();
    }
    const delta = Math.min(64, Math.max(0, now - (previous ?? now)));
    previous = now;
    const ready = scene.draw(delta, drones(), motion.matches, cinematic);
    if (cover) {
      paintedLayer = ready ? currentLayer : undefined;
      canvas.dataset.painted = ready ? 'ready' : 'fallback';
    }
    if (cover || !motion.matches || scene.hasEffects()) schedule();
    else previous = undefined;
  }
  function pause() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = previous = undefined;
  }
  function markOffline() {
    if (disposed) return;
    art.markOffline?.();
  }
  function recover() {
    if (disposed) return;
    scene.recover?.('online');
    invalidate();
  }
  function visibility() {
    if (document.hidden) pause();
    else {
      scene.recover?.('default');
      invalidate();
    }
  }
  const observer = new ResizeObserver(invalidate);
  observer.observe(canvas);
  observer.observe(stage);
  motion.addEventListener('change', invalidate);
  window.addEventListener('resize', invalidate);
  window.addEventListener('offline', markOffline);
  window.addEventListener('online', recover);
  document.addEventListener('visibilitychange', visibility);
  schedule();
  return {
    activity: scene.activity,
    invalidate,
    setCinematic(enabled: boolean) {
      cinematic = enabled;
      schedule();
    },
    feedback(kind: Feedback, ore?: number) {
      if (!disposed && !document.hidden) {
        scene.feedback(kind, motion.matches, ore);
        schedule();
      }
    },
    dispose() {
      disposed = true;
      pause();
      observer.disconnect();
      motion.removeEventListener('change', invalidate);
      window.removeEventListener('resize', invalidate);
      window.removeEventListener('offline', markOffline);
      window.removeEventListener('online', recover);
      document.removeEventListener('visibilitychange', visibility);
    },
  };
}
