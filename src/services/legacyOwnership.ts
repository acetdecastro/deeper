import { isForeignSave, SAVE_STORAGE_KEY } from './persistence';

// Temporary bridge for 595601c. Only the holder of deeper:game may send
// claims. Old tabs save on receiving one, but never acknowledge success.
const key = 'deeper:active_tab';
const prefix = 'web-lock-pending:';

export function watchLegacyOwnership(onClaim: () => void, onWrite: () => void) {
  let channel: BroadcastChannel | undefined;
  let record: string | null = null;
  try {
    channel = new BroadcastChannel('deeper:tab_lock');
    channel.onmessage = ({ data }) => {
      if (
        data?.type === 'claim' &&
        typeof data.tabId === 'string' &&
        !data.tabId.startsWith(prefix)
      ) {
        onClaim();
      }
    };
  } catch {
    // Older clients also use storage events.
  }

  function storage({ key: changed, newValue }: StorageEvent) {
    if (!newValue || (changed !== key && changed !== SAVE_STORAGE_KEY)) return;
    try {
      // A delayed notification may describe an already superseded write.
      if (localStorage.getItem(changed) !== newValue) return;
    } catch {
      onClaim();
      return;
    }
    if (changed === key) {
      if (!newValue.startsWith(prefix)) onClaim();
    } else if (isForeignSave(newValue)) {
      onWrite();
    }
  }
  window.addEventListener('storage', storage);

  return {
    present: () => Boolean(localStorage.getItem(key)),
    pause() {
      const tabId = prefix + crypto.randomUUID();
      try {
        record = localStorage.getItem(key);
        localStorage.setItem(key, tabId);
        record = tabId;
      } catch {
        // Still try the channel when storage is full.
      }
      channel?.postMessage({ type: 'claim', tabId });
    },
    confirm(clear = true) {
      // Never clear another legacy claim that raced the confirmation.
      const latest = localStorage.getItem(key);
      if (latest && latest !== record) return false;
      if (clear && latest) localStorage.removeItem(key);
      return true;
    },
    cleanup() {
      window.removeEventListener('storage', storage);
      channel?.close();
    },
  };
}
