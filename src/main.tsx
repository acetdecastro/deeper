import {
  Component,
  lazy,
  StrictMode,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { PlaytestNotice } from './components/Playtest';
import { playtestEnabled, readPlaytestConfig, type PlaytestConfig } from './services/admission';
import { gameplayAudio } from './audio/gameplay';
import { useAccount } from './services/useAccount';
import { returning, signedOutMarker, previousLogout } from './startup';
import { auth } from './firebase';
import type { RestoreIntent } from './services/ownership';

const Launch = lazy(() => import('./launch/Launch'));

// Keep recovery in the entry bundle. The boundary deliberately excludes App.
class LaunchBoundary extends Component<{ children: ReactNode; failed: () => void }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.failed();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const panel = 'grid min-h-dvh place-content-center justify-items-center gap-4 p-6 text-center';
const action = 'min-h-12 cursor-pointer rounded bg-amber-300 px-6 font-bold text-slate-950';
const checking = <p role="status">Checking saved progress…</p>;
type Phase = 'checking' | 'retry' | 'launch' | 'starting' | 'entering' | 'gameplay';

const disclosureKey = 'deeper:playtest:01:acknowledged';

// Regular launches have no dependency on the admission service. A marked
// document must positively confirm the configuration before mounting a miner.
function PlaytestEntry() {
  const [settings, setSettings] = useState<PlaytestConfig>();
  const [error, setError] = useState(false);
  const request = useRef<Promise<PlaytestConfig> | null>(null);
  useEffect(() => {
    if (error) return;
    let active = true;
    (request.current ??= readPlaytestConfig()).then(
      (config) => {
        if (active) setSettings(config);
      },
      () => {
        if (active) setError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [error]);
  if (settings) return <Entry playtest={settings} />;
  return (
    <PlaytestNotice
      status={error ? (navigator.onLine ? 'unavailable' : 'offline') : 'checking'}
      maxPlayers={100}
      onRetry={() => {
        request.current = null;
        setError(false);
      }}
    />
  );
}

function Entry({ playtest }: { playtest?: PlaytestConfig }) {
  const [prepared, setPrepared] = useState(!playtest);
  const [acknowledged, setAcknowledged] = useState(() => {
    if (!playtest) return true;
    try {
      return localStorage.getItem(disclosureKey) === 'yes';
    } catch {
      return false;
    }
  });
  const [phase, setPhase] = useState<Phase>('checking');
  const [unavailable, setUnavailable] = useState(false);
  const requested = useRef(false);
  const fresh = useRef(false);
  const intent = useRef<RestoreIntent | undefined>(undefined);
  const inspection = useRef<Promise<boolean> | null>(null);
  const gameplay = phase === 'gameplay' || (phase === 'entering' && unavailable);

  useEffect(() => {
    if (phase !== 'checking' && phase !== 'starting') return;
    // Share one check across StrictMode effect replays. Ignore retired observers.
    let active = true;
    const attempt = (inspection.current ??= returning());
    function complete(next: Phase) {
      if (!active) return;
      inspection.current = null;
      setPhase(next);
    }
    attempt.then(
      (resume) => {
        // A different tab may have started since the initial inspection.
        fresh.current =
          requested.current &&
          !resume &&
          (!intent.current || intent.current.action === 'freshGuest');
        if (resume) complete('gameplay');
        else if (phase === 'starting') complete('entering');
        // A storage retry after a deliberate start has no mounted launch scene.
        else complete(requested.current ? 'gameplay' : 'launch');
      },
      () => complete('retry'),
    );
    return () => {
      active = false;
    };
  }, [phase]);

  const account = useAccount(start);
  useEffect(() => () => gameplayAudio.dispose(), []);
  function guest(event?: React.MouseEvent) {
    if (event?.isTrusted) gameplayAudio.guest();
    // Both the illustrated and download-fallback buttons request guest play.
    // Neither can grant access to a previously signed-out Google miner.
    let marker;
    try {
      marker = signedOutMarker();
      if (!marker && previousLogout()) {
        start({ action: 'freshGuest' });
        return;
      }
    } catch {
      // Unreadable historical sign-out state cannot authorize entry.
      if (playtest) {
        setPhase('retry');
        return;
      }
    }
    if (marker?.pending) {
      // Remember the identity already visible at the click. A cold start may
      // still be waiting for Firebase to restore its persisted user.
      start({
        revision: marker.revision,
        uid: auth.currentUser?.uid ?? null,
        action: 'resumeGuest',
      });
    } else {
      start(marker && { revision: marker.revision, uid: null, action: 'guest' });
    }
  }

  function start(entry?: RestoreIntent) {
    if (requested.current) return;
    requested.current = true;
    intent.current = entry;
    setPhase('starting');
  }

  useEffect(() => {
    if (!gameplay || !requested.current) return;
    const focus = () => {
      if (!document.querySelector('dialog[open]'))
        document.querySelector<HTMLElement>('.dig:enabled')?.focus({ preventScroll: true });
    };
    focus();
    const observer = new MutationObserver(() => {
      focus();
      observer.disconnect();
    });
    if (document.querySelector('.dig:disabled'))
      observer.observe(document.querySelector('.dig')!, {
        attributes: true,
        attributeFilter: ['disabled'],
      });
    return () => observer.disconnect();
  }, [gameplay]);

  if (phase === 'checking') return <main className={panel}>{checking}</main>;
  if (phase === 'retry')
    return (
      <main className={panel}>
        <h1 className="text-2xl font-bold">Save unavailable</h1>
        <p role="alert" className="max-w-sm">
          We couldn’t check your saved progress. Allow site storage and try again.
        </p>
        <button type="button" className={action} onClick={() => setPhase('checking')}>
          Retry
        </button>
      </main>
    );

  const requestedPlay = gameplay || phase === 'entering';
  return (
    <>
      {requestedPlay && !acknowledged && playtest && (
        <PlaytestNotice
          status="disclosure"
          feedbackUrl={playtest.feedbackUrl}
          maxPlayers={playtest.maxPlayers}
          onRetry={() => {
            try {
              localStorage.setItem(disclosureKey, 'yes');
            } catch {
              /* Only for this visit. */
            }
            setAcknowledged(true);
          }}
        />
      )}
      {requestedPlay && acknowledged && (
        <App
          fresh={fresh.current}
          intent={intent.current}
          entering={!gameplay}
          playtest={playtest}
          onPrepared={setPrepared}
        />
      )}
      {!gameplay &&
        (unavailable ? (
          <main className={panel}>
            <h1 className="text-2xl font-bold">Launch unavailable</h1>
            <p role="alert" className="max-w-sm">
              The launch screen couldn’t load. Reload the page or play as a guest.
            </p>
            <button
              type="button"
              className={action + ' guest-fallback'}
              disabled={phase === 'starting'}
              onClick={guest}
            >
              START DIGGING
            </button>
            {phase === 'starting' ? checking : <p>Guest progress is saved on this device.</p>}
            <button
              type="button"
              className="min-h-12 cursor-pointer px-6 underline"
              disabled={phase === 'starting'}
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
          </main>
        ) : (
          <LaunchBoundary failed={() => setUnavailable(true)}>
            <Suspense
              fallback={
                <p role="status" className={panel}>
                  Preparing the descent…
                </p>
              }
            >
              <Launch
                account={account}
                start={guest}
                finish={() => setPhase('gameplay')}
                entering={phase === 'entering' && prepared}
                checking={phase === 'starting' || (phase === 'entering' && !prepared)}
              />
            </Suspense>
          </LaunchBoundary>
        ))}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>{playtestEnabled ? <PlaytestEntry /> : <Entry />}</StrictMode>,
);
