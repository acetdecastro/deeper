import { gameplayAudio } from '../audio/gameplay';
import { Icon } from './Icon';
import { useLayoutEffect, useMemo, useState } from 'react';
import { createDigHold } from '../game/manualDig';
import { formatSmallNumber } from '../game/format';

interface DigButtonProps {
  orePerTap: number;
  effectiveMetersPerTap: number;
  disabled: boolean;
  onDig: () => number;
  onHold: (held: boolean) => void;
}

export function DigButton({
  orePerTap,
  effectiveMetersPerTap,
  disabled,
  onDig,
  onHold,
}: DigButtonProps) {
  const [pose, setPose] = useState('');
  const hold = useMemo(() => {
    let accepted = false;
    let sustained = false;
    const controller = createDigHold(() => {
      accepted = onDig() > 0;
      if (accepted && sustained) gameplayAudio.sustain();
    });
    let timer: ReturnType<typeof setTimeout>;
    return {
      ...controller,
      start(input: string | number) {
        if (!controller.start(input)) return;
        onHold(true);
        setPose('pressed');
        if (accepted) gameplayAudio.sustain(true);
        timer = setTimeout(() => {
          setPose('holding');
          sustained = true;
          if (accepted) gameplayAudio.sustain();
        }, 200);
      },
      stop(input?: string | number) {
        if (!controller.stop(input)) return;
        sustained = false;
        gameplayAudio.release();
        onHold(false);
        clearTimeout(timer);
        setPose('');
      },
    };
  }, [onDig, onHold]);
  useLayoutEffect(() => {
    const cancel = () => hold.stop();
    const visibility = () => {
      if (document.hidden) cancel();
    };
    const release = (event: KeyboardEvent) => {
      if (event.key === ' ') hold.stop(' ');
    };
    const shortcut = (event: KeyboardEvent) => {
      if (
        event.key !== ' ' ||
        event.defaultPrevented ||
        disabled ||
        document.hidden ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.shiftKey ||
        event.isComposing ||
        document.querySelector('dialog[open], [role="dialog"], [aria-modal="true"]') ||
        (event.target instanceof Element &&
          event.target.closest(
            'button, input, textarea, select, a, summary, form, [contenteditable], [role], [tabindex]',
          ))
      )
        return;
      event.preventDefault();
      if (!event.repeat) hold.start(' ');
    };
    const stopShortcut = (event: FocusEvent) => {
      if (!(event.target instanceof Element && event.target.matches('.dig'))) hold.stop(' ');
    };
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
        onClick={(e) => {
          if (e.detail === 0 && !document.hidden) hold.click();
        }}
        disabled={disabled}
        className={`dig ${pose}`}
        aria-keyshortcuts="Space"
      >
        <Icon name="dig" size={32} variant="-on-yellow" />
        <span>DIG</span>
        <span className="sr-only">
          +{orePerTap.toLocaleString()} ore · +{formatSmallNumber(effectiveMetersPerTap)} m
        </span>
        <small>SPACE</small>
      </button>
    </section>
  );
}
