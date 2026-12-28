import { lazy, StrictMode, Suspense, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { returning } from './startup';

const Launch = lazy(() => import('./launch/Launch'));
function Entry({ resume }: { resume: boolean }) {
  const [phase, setPhase] = useState(resume ? 'gameplay' : 'launch');
  const requested = useRef(false);
  useEffect(() => {
    if (phase !== 'gameplay' || !requested.current) return;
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
  }, [phase]);
  return (
    <>
      {phase !== 'launch' && <App entering={phase === 'entering'} />}
      {phase !== 'gameplay' && (
        <Suspense fallback={<p role="status">Preparing the descent…</p>}>
          <Launch
            start={async () => {
              if (requested.current) return;
              requested.current = true;
              // A different tab may have started since the initial inspection.
              setPhase((await returning()) ? 'gameplay' : 'entering');
            }}
            finish={() => setPhase('gameplay')}
            entering={phase === 'entering'}
          />
        </Suspense>
      )}
    </>
  );
}
const root = createRoot(document.getElementById('root')!);
void returning().then((resume) =>
  root.render(
    <StrictMode>
      <Entry resume={resume} />
    </StrictMode>,
  ),
);
