import { useEffect, useRef } from 'react';
import { characterImage, clips } from '../rendering/assets';

// The banner has no gameplay callbacks. Use stepped browser keyframes to
// crop the cached image without creating another game render loop.
export function Sleeper({ onAwake }: { onAwake?: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const clip = clips.get(onAwake ? 'sleeper.wake' : 'sleeper.breathe')!;
  const { frameWidth, frameHeight } = clip;
  useEffect(() => {
    const element = host.current!;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let disposed = false;
    let animation: Animation | undefined;
    const visibility = () => {
      if (document.hidden || (motion.matches && clip.loop)) animation?.pause();
      else animation?.play();
    };
    function start() {
      animation?.cancel();
      const image = element.firstElementChild;
      if (!image) return;
      let elapsed = 0;
      const frames = clip.frameDurationMs.map((duration, i) => {
        const offset = elapsed / clip.length;
        elapsed += duration;
        const index = motion.matches ? (clip.reducedMotionFrame ?? 0) : i;
        return {
          offset,
          transform: 'translateX(' + -index * frameWidth + 'px)',
          easing: 'steps(1, end)',
        };
      });
      frames.push({ ...frames[frames.length - 1], offset: 1 });
      animation = image.animate(frames, {
        duration: clip.length,
        iterations: clip.loop ? Infinity : 1,
        fill: 'forwards',
      });
      if (onAwake) animation.onfinish = onAwake;
      if (document.hidden || (motion.matches && clip.loop)) animation.pause();
    }
    characterImage(clip).then((image) => {
      if (disposed) return;
      if (!image) {
        onAwake?.();
        return;
      }
      image.style.maxWidth = 'none';
      element.replaceChildren(image);
      start();
    });
    document.addEventListener('visibilitychange', visibility);
    motion.addEventListener('change', start);
    return () => {
      disposed = true;
      animation?.cancel();
      element.replaceChildren();
      document.removeEventListener('visibilitychange', visibility);
      motion.removeEventListener('change', start);
    };
  }, [clip, frameWidth, onAwake]);
  return (
    <div
      ref={host}
      aria-hidden="true"
      className={onAwake ? 'fixed bottom-20 right-3 z-30 pointer-events-none' : 'float-right'}
      style={{
        overflow: 'hidden',
        width: frameWidth,
        height: frameHeight,
        imageRendering: 'pixelated',
      }}
    />
  );
}
