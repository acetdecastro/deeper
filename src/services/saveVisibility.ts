// Chromium can deliver a Web Lock grant before the localStorage change from
// the previous renderer. Advertise the commit number in the lock manager,
// independent of the storage cache. Only deeper:game authorizes gameplay.
const key = 'deeper:commit';
const prefix = key + ':';

export function createSaveVisibility() {
  let generation = 0;
  let retire: (() => void) | undefined;

  async function observe(signal: AbortSignal) {
    const { held } = await navigator.locks.query();
    if (signal.aborted) return;
    const required = Math.max(
      0,
      ...(held ?? [])
        .filter((lock) => lock.name?.startsWith(prefix))
        .map((lock) => Number(lock.name!.slice(prefix.length)))
        .filter(Number.isSafeInteger),
    );
    const read = () => {
      const value = Number(localStorage.getItem(key));
      return Number.isSafeInteger(value) && value >= 0 ? value : 0;
    };
    if (read() < required) {
      await new Promise<void>((resolve, reject) => {
        function finish(error?: unknown) {
          clearTimeout(timer);
          window.removeEventListener('storage', changed);
          signal.removeEventListener('abort', cancel);
          if (error) reject(error);
          else resolve();
        }
        const cancel = () => finish();
        function changed(event: StorageEvent) {
          if (event.key === key) {
            try {
              if (read() >= required) finish();
            } catch (e) {
              finish(e);
            }
          }
        }
        const timer = setTimeout(() => {
          finish(new Error('The latest save has not reached this tab. Retry.'));
        }, 5000);
        signal.addEventListener('abort', cancel);
        window.addEventListener('storage', changed);
      });
    }
    if (signal.aborted) return;
    generation = read();
    if (required) {
      // Acknowledge only after the preceding save is visible. A later owner
      // can also see a still-retiring receipt during rapid three-tab changes.
      localStorage.setItem(key, String(++generation));
      retire?.();
    }
  }

  function publish(release: () => void) {
    const next = generation + 1;
    return navigator.locks.request(prefix + next, { ifAvailable: true }, (receipt) => {
      if (!receipt) throw new Error('Commit number already in use');
      localStorage.setItem(key, String(next));
      // A racing legacy claim can interrupt release after this write.
      generation = next;
      return new Promise<void>((resolve) => {
        function changed(event: StorageEvent) {
          if (event.key === key && Number(event.newValue) > next) retire?.();
        }
        retire = () => {
          window.removeEventListener('storage', changed);
          retire = undefined;
          resolve();
        };
        window.addEventListener('storage', changed);
        release();
      });
    });
  }

  return { observe, publish, cleanup: () => retire?.() };
}
