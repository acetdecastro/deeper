import { rig, loadArt, textures } from './assets';
import { createScene, type Feedback } from './scene';
import { viewport, type Viewport } from './viewport';

export function mountRenderer(
  canvas: HTMLCanvasElement,
  drones: () => number,
  isCrust = () => false,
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
  let paintedCrust: boolean | undefined;
  const art = loadArt(invalidate);
  // Bind the launch preloads before the first paint. Waiting for scene.resize
  // would build and rasterize the procedural cavern for just one hidden frame.
  if (cover) {
    for (const id in textures) art.environment(id);
    art.miners(32);
  }
  const scene = createScene(
    c,
    art,
    isCrust,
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
      } else if (cover && paintedCrust === isCrust()) {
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
      paintedCrust = ready ? isCrust() : undefined;
      canvas.dataset.painted = ready ? 'ready' : 'fallback';
    }
    if (cover || !motion.matches || scene.hasEffects()) schedule();
    else previous = undefined;
  }
  function pause() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = previous = undefined;
  }
  function visibility() {
    if (document.hidden) pause();
    else invalidate();
  }
  const observer = new ResizeObserver(invalidate);
  observer.observe(canvas);
  observer.observe(stage);
  motion.addEventListener('change', invalidate);
  window.addEventListener('resize', invalidate);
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
      document.removeEventListener('visibilitychange', visibility);
    },
  };
}
