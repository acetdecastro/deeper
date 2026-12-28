import { rig, loadArt } from './assets';
import { createScene, type Feedback } from './scene';
import { viewport, type Viewport } from './viewport';

export function mountRenderer(
  canvas: HTMLCanvasElement,
  drones: () => number,
  isCrust = () => false,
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
  const scene = createScene(
    c,
    loadArt(invalidate),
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
    schedule();
  }
  function render(now: number) {
    frame = undefined;
    if (disposed || document.hidden) return;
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
      } else scene.prepare();
    }
    const delta = Math.min(64, Math.max(0, now - (previous ?? now)));
    previous = now;
    scene.draw(delta, drones(), motion.matches, cinematic);
    if (!motion.matches || scene.hasEffects()) schedule();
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
