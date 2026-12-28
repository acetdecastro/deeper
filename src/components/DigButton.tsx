import { useLayoutEffect, useMemo } from 'react';
import { createDigHold } from '../game/manualDig';
import { formatSmallNumber } from '../game/format';

interface DigButtonProps {
  orePerTap: number;
  effectiveMetersPerTap: number;
  disabled: boolean;
  onDig: () => void;
}

export function DigButton({
  orePerTap,
  effectiveMetersPerTap,
  disabled,
  onDig,
}: DigButtonProps) {
  const hold = useMemo(() => createDigHold(onDig), [onDig]);
  useLayoutEffect(() => {
    const cancel = () => hold.stop();
    const visibility = () => { if (document.hidden) cancel(); };
    const release = (event: KeyboardEvent) => {
      if (event.key === ' ') hold.stop(' ');
    };
    const shortcut = (event: KeyboardEvent) => {
      if (event.key !== ' ' || event.defaultPrevented || disabled || document.hidden ||
          event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.isComposing ||
          document.querySelector('dialog[open], [role="dialog"], [aria-modal="true"]') ||
          (event.target instanceof Element && event.target.closest(
            'button, input, textarea, select, a, summary, form, [contenteditable], [role], [tabindex]'
          ))) return;
      event.preventDefault();
      if (!event.repeat) hold.start(' ');
    };
    const stopShortcut = () => hold.stop(' ');
    document.addEventListener('keydown', shortcut);
    document.addEventListener('keyup', release);
    document.addEventListener('focusin', stopShortcut);
    window.addEventListener('blur', cancel);
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      cancel();
      document.removeEventListener('keydown', shortcut);
      document.removeEventListener('keyup', release);
      document.removeEventListener('focusin', stopShortcut);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('pagehide', cancel);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [hold, disabled]);

  return (
    <section>
      <button
        type="button"
        style={{ WebkitTouchCallout: 'none' }}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (disabled || !e.isPrimary || e.button !== 0 || document.hidden) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          hold.start(e.pointerId);
        }}
        onPointerUp={(e) => hold.stop(e.pointerId)}
        onPointerCancel={(e) => hold.stop(e.pointerId)}
        onLostPointerCapture={(e) => hold.stop(e.pointerId)}
        onBlur={() => hold.stop()}
        onKeyDown={(e) => {
          if (e.key !== ' ' && e.key !== 'Enter') return;
          e.preventDefault();
          if (!e.repeat && !document.hidden) hold.start(e.key);
        }}
        onKeyUp={(e) => {
          if (e.key !== ' ' && e.key !== 'Enter') return;
          e.preventDefault();
          hold.stop(e.key);
        }}
        // Pointer clicks already dug on press. Preserve assistive activation.
        onClick={(e) => { if (e.detail === 0 && !document.hidden) hold.click(); }}
        disabled={disabled}
        className="w-full min-h-[76px] py-4 px-6 bg-neutral-900 text-white font-bold text-lg uppercase tracking-widest border-2 border-neutral-900 select-none touch-none cursor-pointer transition-transform duration-75 hover:bg-neutral-800 active:scale-[0.98] active:bg-neutral-700 disabled:bg-neutral-400 disabled:border-neutral-400 disabled:cursor-not-allowed"
      >
        <div>DIG</div>
        <div className="text-xs font-normal normal-case tracking-normal text-neutral-300 mt-1 tabular-nums">
          +{orePerTap.toLocaleString()} ore · +{formatSmallNumber(effectiveMetersPerTap)} m
        </div>
      </button>
      <p className="mt-1 text-center text-xs text-neutral-500">Tap or hold to dig</p>
    </section>
  );
}
