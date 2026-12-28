import { camera } from '../rendering/viewport';
import { tip } from '../rendering/machine';

// Read the registered camera only on resize. Reserve the fully rebounded roof
// and the buried end of the bit, even when the current pose is at rest.
export function observeHud(canvas: HTMLCanvasElement) {
  const shell = canvas.closest<HTMLElement>('.shell')!;
  function fit() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const c = camera(w, h);
    const y = (world: number) => ((c.cy + world) * c.displayHeight) / c.h - c.cropTop;
    const style = getComputedStyle(shell);
    const head = y(-133.5) - parseFloat(style.paddingTop);
    const tail = h - y(tip.y) - parseFloat(style.paddingBottom);
    shell.dataset.head =
      head >= 190 ? 'full' : head >= 144 ? 'medium' : head >= 110 ? 'small' : 'mini';
    shell.dataset.tail =
      tail >= 215 ? 'full' : tail >= 182 ? 'medium' : tail >= 156 ? 'small' : 'mini';
    shell.dataset.compact = String(
      h - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) <= 667,
    );
  }
  const observer = new ResizeObserver(fit);
  observer.observe(canvas);
  observer.observe(shell, { box: 'content-box' });
  fit();
  return () => observer.disconnect();
}
