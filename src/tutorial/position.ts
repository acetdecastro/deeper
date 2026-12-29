import { camera, viewport } from '../rendering/viewport';
import { rig } from '../rendering/assets';
import { tip } from '../rendering/machine';
import type { Lesson } from './progress';

// Fit to the registered, fully rebounded rig. Neither a frame sample nor a
// guess about the device's aspect ratio is sufficient at the tablet cutover.
export function position(
  card: HTMLElement,
  step: Lesson,
  wide: boolean,
  browsing: boolean,
  crust: boolean,
) {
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
  const canvas = find('.cavern canvas');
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
    let y: number;
    if (wide) {
      const panel = workshop.getBoundingClientRect();
      card.dataset.place = 'desk';
      card.style.width = px(panel.width);
      card.style.left = px(panel.left);
      y = panel.bottom - stage.top + 8;
    } else {
      const c = camera(width, height);
      const v = viewport(width, height, devicePixelRatio, rig.canvas.width, rig.canvas.height);
      const scale = crust ? c.displayHeight / c.h : v.scale / v.density;
      const roof = crust
        ? (c.cy - 133.5) * scale - c.cropTop
        : v.y / v.density - (tip.y + 133.5) * scale;
      if (width > height && roof - bottom < 84) {
        // Short landscape has a clear band left of the cockpit, above
        // the ledge. Sync and both input rails retain their entire area.
        const left = parseFloat(style.getPropertyValue('--left')) + 7;
        delete shell.dataset.guide;
        card.dataset.place = 'side';
        card.style.width = px(Math.min(362, width / 2 - 55 * scale - left));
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
        const start = Math.max(bottom, hud.getBoundingClientRect().bottom - stage.top);
        y = start + Math.max(1, (roof - start - card.offsetHeight) / 2);
      }
    }
    card.style.top = px(top + Math.max(y, safe));
  }

  const observer = new ResizeObserver(fit);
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
    observer.disconnect();
    visibility.disconnect();
    target.removeAttribute('data-tutorial-target');
    delete shell.dataset.guide;
    delete card.dataset.place;
    card.style.removeProperty('width');
    card.style.removeProperty('left');
    card.style.removeProperty('top');
  };
}
