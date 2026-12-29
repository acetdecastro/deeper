import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Account } from '../services/account';
import { AccountAction, AccountMessage } from '../components/AccountAction';
import { worldRequest } from '../startup';
import { layout, type Layout } from './layout';
import { brand } from './scenery';
import { mountLaunch } from './renderer';
import ui from './ui-layout.json';
import './launch.css';

const atlas = brand + 'ui-v01.png';
function sprite(name: string, scale = 1) {
  const [x, y, w, h] = ui.frames[name as keyof typeof ui.frames];
  return {
    backgroundImage: 'url("' + atlas + '")',
    backgroundPosition: -x * scale + 'px ' + -y * scale + 'px',
    backgroundSize: 759 * scale + 'px ' + 329 * scale + 'px',
    width: w * scale,
    height: h * scale,
  };
}
function measure(node: HTMLElement) {
  const style = getComputedStyle(node),
    v = window.visualViewport;
  return layout(Math.round(v?.width ?? innerWidth), Math.round(v?.height ?? innerHeight), {
    top: parseFloat(style.paddingTop),
    bottom: parseFloat(style.paddingBottom),
    left: parseFloat(style.paddingLeft),
    right: parseFloat(style.paddingRight),
  });
}

function Actions({
  l,
  entering,
  checking,
  start,
  account,
}: {
  l: Layout;
  entering: boolean;
  checking: boolean;
  start: () => void;
  account: Account;
}) {
  const [depth, setDepth] = useState<number>();
  const [pressed, setPressed] = useState(false);
  const [fonts, setFonts] = useState(false);
  const [atlasReady, setAtlas] = useState(false);
  const value = useRef<HTMLSpanElement>(null);
  const [measured, setWidth] = useState(0);
  useEffect(() => {
    let alive = true;
    void Promise.all([
      document.fonts.load('24px "Jersey 10"'),
      document.fonts.load('16px "Jersey 25"'),
    ])
      .then((faces) => {
        if (alive) setFonts(faces.every((family) => family.length > 0));
      })
      .catch(() => {});
    const image = new Image();
    image.src = atlas;
    image
      .decode()
      .then(() => {
        if (alive) setAtlas(true);
      })
      .catch(() => {});
    worldRequest(true)
      .then((world) => {
        if (alive) setDepth(world.total_depth_meters);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  useLayoutEffect(() => {
    const watch = new ResizeObserver(() => setWidth(value.current?.offsetWidth ?? 0));
    watch.observe(value.current!);
    return () => watch.disconnect();
  }, []);
  const { x, y, buttonW: w, buttonH: h, uiRef: r } = l;
  const profile = ui.profiles[r.profile as keyof typeof ui.profiles];
  const face = profile.primary[pressed || entering || checking ? 'pressed' : 'idle'];
  const sx = w / r.primary[2],
    sy = h / r.primary[3],
    d = profile.depth;
  const plate = Math.min(w, Math.max(r.depth[2], measured + 48)),
    dh = r.depth[3];
  const label =
    depth === undefined
      ? '—'
      : (depth / 1000).toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
  const { side, googleY, googleWidth, googleHeight, footerGap } = l;
  const footerY = googleY + googleHeight;

  return (
    <>
      <h1 style={{ left: l.logoX, top: l.logoTop, width: l.logoWidth, height: l.logoHeight }}>
        <img alt="DEEPER" src={brand + 'logo-v01.png'} width={l.logoWidth} height={l.logoHeight} />
      </h1>
      <p
        className="promise"
        style={{
          left: l.logoX,
          top: l.tagY,
          fontSize: fonts ? l.tagline : Math.min(l.tagline, l.logoWidth / 17),
        }}
      >
        ONE PLANET. ONE SHARED DIG.
      </p>
      <p
        className="launch-depth"
        style={{
          left: x,
          top: l.depthY,
          width: plate,
          height: dh,
          fontSize: fonts ? d.labelSize : Math.min(15, d.labelSize),
        }}
      >
        <span className="sr-only">World depth </span>
        {atlasReady && (
          <>
            {[0, 1, 2].map((i) => {
              const original = r.depth[2],
                left = i === 0 ? 0 : i === 1 ? 15 : plate - 15;
              const [ax, ay] = ui.frames[d.frame as keyof typeof ui.frames];
              const slice = i === 0 ? 0 : i === 1 ? 15 : original - 15;
              return (
                <i
                  key={i}
                  style={{
                    ...sprite(d.frame),
                    left,
                    width: i === 1 ? original - 30 : 15,
                    backgroundPosition: -(ax + slice) + 'px ' + -ay + 'px',
                    transform:
                      i === 1 ? 'scaleX(' + (plate - 30) / (original - 30) + ')' : undefined,
                    transformOrigin: 'left',
                  }}
                />
              );
            })}
            <i style={{ ...sprite(d.ornament), left: d.at[0], top: d.at[1] }} />
          </>
        )}
        <span ref={value} style={{ position: 'relative', marginLeft: 16 }}>
          {label} km deep
        </span>
      </p>
      <button
        type="button"
        className="launch-start"
        disabled={entering || checking || account.busy}
        onClick={account.linked ? account.google : start}
        onPointerDown={(e) => {
          if (e.isPrimary && e.button === 0) {
            setPressed(true);
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        }}
        onLostPointerCapture={() => setPressed(false)}
        onPointerCancel={() => setPressed(false)}
        onKeyDown={(e) => {
          if (e.repeat) e.preventDefault();
        }}
        style={{
          top: y,
          left: x,
          width: w,
          height: h,
          fontSize: fonts ? face.labelSize * sx : w / 14,
          background: atlasReady ? 'transparent' : '#ffcc26',
        }}
      >
        {atlasReady && (
          <i
            style={{
              ...sprite(face.frame, 2),
              transformOrigin: 'top left',
              transform: 'scale(' + sx + ',' + sy + ')',
            }}
          >
            {face.at.map(([left, top], i) => (
              <i key={i} style={{ ...sprite(face.ornament, 2), left, top }} />
            ))}
          </i>
        )}
        <span style={{ position: 'relative', top: face.labelCenter[1] * sy - h / 2 }}>
          START DIGGING
        </span>
      </button>
      <p
        className="launch-help"
        style={{
          left: x,
          top: y + h + r.guest[1] - r.primary[1] - r.primary[3],
          fontSize: Math.min(l.label, side / 12.8),
          width: side,
        }}
      >
        {checking ? (
          <span role="status">Checking saved progress…</span>
        ) : account.linked ? (
          'Resume your Google miner'
        ) : (
          'Play instantly as a guest'
        )}
      </p>
      <div
        className={account.linked ? 'launch-provider shell' : 'launch-provider'}
        style={{ left: x, top: googleY, width: googleWidth, height: googleHeight }}
      >
        <AccountAction account={account} disabled={entering || checking} />
      </div>
      <div
        className="launch-help disclosure"
        style={{
          left: x,
          top: footerY + footerGap,
          width: side,
          fontSize: fonts ? l.copy : Math.min(l.copy, side / (l.split ? 15 : 26)),
        }}
      >
        <AccountMessage account={account} />
        {!account.message &&
          !account.busy &&
          (account.linked ? (
            'Ore and upgrades stay on this device.'
          ) : (
            <>
              Keep your miner profile and contributions across devices.
              <br />
              Guest progress is saved on this device.
            </>
          ))}
      </div>
    </>
  );
}

export default function Launch({
  account,
  entering,
  checking,
  start,
  finish,
}: {
  entering: boolean;
  checking: boolean;
  start: () => void;
  finish: () => void;
  account: Account;
}) {
  const root = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    controls = useRef<HTMLDivElement>(null);
  const renderer = useRef<ReturnType<typeof mountLaunch> | null>(null);
  const [view, setView] = useState<Layout>();
  const done = useRef(finish);
  useLayoutEffect(() => {
    const resize = () => setView(measure(root.current!));
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(root.current!);
    window.visualViewport?.addEventListener('resize', resize);
    return () => {
      observer.disconnect();
      window.visualViewport?.removeEventListener('resize', resize);
    };
  }, []);
  useLayoutEffect(() => {
    if (!view) return;
    if (!renderer.current && canvas.current!.getContext('2d'))
      renderer.current = mountLaunch(canvas.current!, controls.current!, done.current);
    renderer.current?.resize(view);
  }, [view]);
  useEffect(
    () => () => {
      renderer.current?.dispose();
      renderer.current = null;
    },
    [],
  );
  useLayoutEffect(() => {
    if (!entering) return;
    if (!renderer.current) {
      done.current();
      return;
    }
    renderer.current.enter();
    const timer = setTimeout(done.current, 1800);
    return () => clearTimeout(timer);
  }, [entering]);
  return (
    <div ref={root} className="first-descent" role="region" aria-label="The First Descent">
      <canvas ref={canvas} aria-hidden="true" />
      <div ref={controls} className="launch-controls" aria-busy={entering}>
        {view && (
          <Actions
            l={view}
            account={account}
            checking={checking}
            entering={entering}
            start={start}
          />
        )}
      </div>
    </div>
  );
}
