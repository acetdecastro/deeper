import { projectionFor } from '../rendering/projection';
import { tip } from '../rendering/machine';
import type { Lesson } from './progress';

// Fit to the registered, fully rebounded rig. Neither a frame sample nor a
// guess about the device's aspect ratio is sufficient at the tablet cutover.
export function position(card: HTMLElement, step: Lesson, wide: boolean, browsing: boolean) {
  const shell = card.closest<HTMLElement>('.shell')!;
  const find = (selector: string) => shell.querySelector<HTMLElement>(selector)!;
  const target = find(
    step === 'dig' && !browsing
      ? '.dig'
      : !wide
        ? '[data-tab="' + step + '"]'
        : step === 'workshop'
          ? '.workshop .panel-title'
          : '.hud',
  );
  const canvas = find('.cavern canvas') as HTMLCanvasElement;
  const mast = find('.mast');
  const hud = find('.hud');
  const workshop = find('.workshop');
  const px = (n: number) => Math.floor(n) + 'px';

  function fit() {
    if (browsing) return;
    const stage = canvas.getBoundingClientRect();
    const { width, height } = stage;
    const top = stage.top + scrollY;
    const bottom = mast.getBoundingClientRect().bottom - stage.top;
    const style = getComputedStyle(shell);
    const safe = parseFloat(style.paddingTop);
    shell.removeAttribute('data-split');
    let y: number;
    if (wide) {
      const panel = workshop.getBoundingClientRect();
      card.dataset.place = 'desk';
      card.style.width = px(panel.width);
      card.style.left = px(panel.left);
      y = panel.bottom - stage.top + 8;
    } else {
      const projection = projectionFor(canvas);
      if (!projection) return;
      const { registration: c, view } = projection;
      const sx = c ? c.displayWidth / c.w : (view.scale * width) / view.w;
      const center = stage.left + (c ? c.cx * sx - c.cropLeft : (view.x * width) / view.w);
      const roof = c
        ? ((c.cy - 133.5) * c.displayHeight) / c.h - c.cropTop
        : ((view.y - (tip.y + 133.5) * view.scale) * height) / view.h;
      if (width > height && roof - bottom < 84) {
        // Short landscape has a clear band left of the cockpit, above
        // the ledge. Sync and both input rails retain their entire area.
        const left = parseFloat(style.getPropertyValue('--left')) + 7;
        delete shell.dataset.guide;
        card.dataset.place = 'side';
        card.style.width = px(Math.min(362, center - 55 * sx - left));
        card.style.left = px(left);
        y = Math.max(bottom, hud.getBoundingClientRect().bottom - stage.top) + 2;
      } else {
        card.dataset.place = roof - bottom < 108 ? 'tight' : 'center';
        card.style.width = px(Math.min(456, document.documentElement.clientWidth - 16));
        card.style.left = px((document.documentElement.clientWidth - card.offsetWidth) / 2);
        const space = roof - bottom - card.offsetHeight - 10;
        shell.dataset.guide =
          space >= 142
            ? 'full'
            : space >= 76
              ? 'medium'
              : space >= 48
                ? 'line'
                : space >= 26
                  ? 'short'
                  : 'mast';
        const start = Math.max(
          bottom,
          hud.getBoundingClientRect().bottom - stage.top,
          find('.hud strong').getBoundingClientRect().bottom - stage.top,
        );
        // A high procedural roof can leave room for just one row. Keep
        // the two readouts beside the rig and the callout above it.
        if (roof - start < card.offsetHeight + 2) {
          shell.dataset.guide = 'mast';
          shell.dataset.split = '';
          shell.style.setProperty('--guide-row', px(card.offsetHeight + 5));
          y = safe;
        } else {
          y = start + Math.max(1, (roof - start - card.offsetHeight) / 2);
        }
      }
    }
    card.style.top = px(top + Math.max(y, safe));
  }

  const observer = new ResizeObserver(fit);
  canvas.addEventListener('projectionchange', fit);
  observer.observe(canvas);
  observer.observe(shell);
  observer.observe(card);
  observer.observe(mast);
  if (wide) observer.observe(workshop);
  let disposed = false;
  const visibility = new IntersectionObserver(([entry]) => {
    if (disposed) return;
    card.hidden = !entry.isIntersecting;
    target.toggleAttribute('data-tutorial-target', entry.isIntersecting);
  });
  visibility.observe(target);
  target.toggleAttribute('data-tutorial-target', true);
  fit();
  return () => {
    disposed = true;
    canvas.removeEventListener('projectionchange', fit);
    observer.disconnect();
    visibility.disconnect();
    target.removeAttribute('data-tutorial-target');
    delete shell.dataset.guide;
    shell.removeAttribute('data-split');
    shell.style.removeProperty('--guide-row');
    delete card.dataset.place;
    card.style.removeProperty('width');
    card.style.removeProperty('left');
    card.style.removeProperty('top');
  };
}
