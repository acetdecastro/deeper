import { gameplayAudio } from '../audio/gameplay';
import {
  Component,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { useGameStore } from '../stores/gameStore';
import {
  advance,
  affordable,
  initialProgress,
  lesson,
  preference,
  type Action,
  type Lesson,
} from './progress';
import { position } from './position';
import './guide.css';

const hints = {
  dig: [1, 'Tap DIG to earn ore. Hold it to keep drilling!'],
  workshop: [2, 'You can upgrade your gear! Visit the Workshop.'],
  world: [3, "We're all digging together! Synced digs add to World Depth."],
} as const;
const prefs = preference();

export interface GuideActions {
  act: (action: Action) => void;
  hold: (held: boolean) => void;
  replay: () => void;
}

interface Props {
  ref: Ref<GuideActions>;
  fresh: boolean;
  priorIdentity: boolean;
  checkpoint: boolean;
  wide: boolean;
  browsing: boolean;
  blocked: boolean;
  layer: string;
}

// Only the guide lives in this boundary. A failed hint must never take the
// canvas, account controls or the player's input controller down with it.
class Optional extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function Guide(props: Props) {
  return (
    <Optional>
      <Lessons {...props} />
    </Optional>
  );
}

function available() {
  const state = useGameStore.getState();
  return state.hydrated && !state.isSecondaryTab && !state.identityRetired && !document.hidden;
}

function Lessons({ ref, fresh, priorIdentity, checkpoint, wide, browsing, blocked, layer }: Props) {
  // This component mounts only AFTER the owner has hydrated, and unmounts
  // on every handoff. Read the preference anew on the next ownership grant.
  const [entry] = useState(() => {
    const raw = prefs.read();
    const state = useGameStore.getState();
    const empty =
      !state.ore &&
      !state.pendingRawPower &&
      !state.unresolvedSubmission &&
      !state.totalContributedMeters &&
      !state.drillLevel &&
      !state.droneLevel &&
      !state.capacitorLevel;
    return {
      raw,
      initial: initialProgress(raw, fresh && empty, checkpoint),
      checkProfile: fresh && empty && priorIdentity,
    };
  });
  const [progress, setProgress] = useState(entry.initial);
  const [replay, setReplay] = useState<Lesson | null>(null);
  const [held, hold] = useState(false);
  const [interrupted, interrupt] = useState(document.hidden);
  const [shown, show] = useState<Lesson | null>(null);
  const uid = useGameStore((s) => s.playerUid);
  const loaded = useGameStore((s) => s.profileLoaded);
  const existing = useGameStore((s) => !!s.profile);
  const upgraded = useGameStore((s) => !!(s.drillLevel || s.droneLevel || s.capacitorLevel));
  const canBuy = useGameStore((s) => progress === 'workshop' && affordable(s));
  const sync = useGameStore((s) => s.syncState);
  const connection = useGameStore((s) => s.connectionStatus);
  const saved = useRef(entry.raw);

  // A restored session may already have a miner. Reuse the owner's
  // profile check. An early manual dig still counts while it is in flight.
  const pending = entry.checkProfile && !loaded;
  useLayoutEffect(() => {
    if (pending || !available() || interrupted) return;
    if (entry.checkProfile && existing && saved.current === entry.raw && lesson(progress)) {
      setProgress(null);
      return;
    }
    if (progress === 'workshop' && upgraded) {
      setProgress(advance(progress, 'purchased'));
      return;
    }
    if (progress && progress !== saved.current) {
      prefs.write(progress);
      saved.current = progress;
    }
  }, [progress, upgraded, pending, entry, existing, interrupted]);

  useLayoutEffect(() => {
    const pause = () => interrupt(true);
    const check = () => interrupt(document.hidden || !!document.querySelector('dialog[open]'));
    check();
    document.addEventListener('visibilitychange', check);
    // React may detach a closed dialog before its queued toggle event can
    // reach document. Observe the actual open attribute, including close().
    const dialogs = new MutationObserver(check);
    dialogs.observe(document.body, { subtree: true, attributeFilter: ['open'] });
    window.addEventListener('pagehide', pause);
    window.addEventListener('pageshow', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      dialogs.disconnect();
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('pageshow', check);
    };
  }, []);

  const step = replay ?? (lesson(progress) ? progress : null);
  const eligible =
    !!step &&
    !blocked &&
    !interrupted &&
    !held &&
    sync !== 'identity_mismatch' &&
    sync !== 'syncing' &&
    (!!replay || (!pending && !browsing && (step !== 'workshop' || canBuy)));

  // Restart a single settling delay on new gameplay feedback or identity.
  // A persistent, nonblocking connection status can then coexist with Mole.
  useLayoutEffect(() => {
    show(null);
    if (replay || !eligible || !step) return;
    const timer = window.setTimeout(
      () => {
        if (available() && !document.querySelector('dialog[open]')) show(step);
      },
      step === 'dig' ? 800 : 700,
    );
    return () => clearTimeout(timer);
  }, [eligible, step, uid, sync, connection, layer, upgraded, replay, browsing]);

  // Moving directly between replay steps keeps the same focused Next button.
  const visible = eligible && (replay || step === shown) ? step : null;

  function act(action: Action) {
    if (!step || !available() || (action !== 'dug' && !visible)) return;
    const next = advance(step, action);
    if (next === step) return;
    if (!replay) setProgress(next);
    else if (lesson(next)) setReplay(next);
    else {
      setReplay(null);
      if (lesson(progress)) setProgress(next);
    }
  }
  useImperativeHandle(ref, () => ({
    act,
    hold: (value) => {
      if (step || !value) hold(value);
    },
    replay: () => {
      if (available()) setReplay('dig');
    },
  }));

  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (visible && card.current)
      return position(card.current, visible, wide, browsing);
  }, [visible, wide, browsing]);

  const [number, message] = visible ? hints[visible] : [];
  return (
    <>
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {message && `Mole. ${message}`}
      </span>
      {visible && (
        <aside className="tutorial card" data-step={number} ref={card} aria-label="How to Play">
          <span className="mole" aria-hidden="true" />
          <p>
            <b>Mole</b> {message}
          </p>
          <button type="button" onClick={() => { act('skip'); gameplayAudio.cue('ui_secondary'); }}>
            Skip
          </button>
          {(replay || visible !== 'dig') && (
            <button type="button" className="gold" onClick={() => { act('next'); gameplayAudio.cue('ui_secondary'); }}>
              {visible === 'world' ? "Let's dig!" : replay ? 'Next' : 'Got it'}
            </button>
          )}
        </aside>
      )}
    </>
  );
}
