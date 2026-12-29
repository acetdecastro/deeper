import cameras from './cameras.json';
import ui from './ui-layout.json';
const round = Math.round;
export const clamp = (x: number) => Math.min(1, Math.max(0, x));
export function ease(t: number) {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
}
export const exchange = 550,
  duration = 600;
export function sample(ms: number, covered: boolean) {
  return ms >= exchange && !covered ? exchange : Math.min(ms, duration);
}
export function pose(t: number, h: number, deck: number, width: number) {
  const s = ease((t - 350) / 150),
    q = clamp((t - 180) / 360);
  const preload = t >= 100 && t < 190;
  return {
    pan: round(2 * (deck - round(0.104 * h)) * s),
    drop: round(Math.min(0.11 * h, 0.425 * width) * s),
    dy: preload ? 2 : 0,
    hydraulic: preload ? 1 : 0,
    track: 0,
    bit: Math.min(11, Math.floor(12 * (0.55 * q + 0.45 * q * q))),
    glow: 0.32 * ease((t - 80) / 100),
    controls: 1 - ease((t - 180) / 170),
    rails: ease((t - 290) / 60),
  };
}
export type Insets = { top: number; bottom: number; left: number; right: number };
type Key = keyof typeof cameras;
export function layout(
  w: number,
  h: number,
  { top, bottom, left, right }: Insets = { top: 0, bottom: 0, left: 0, right: 0 },
) {
  const split = w > h && h <= 510,
    portrait = w / h < 0.87;
  const distance = (k: Key) => {
    const [x, y] = cameras[k].viewport;
    return Math.log(w / x) ** 2 + Math.log(h / y) ** 2;
  };
  const [key, next] = (Object.keys(cameras) as Key[])
    .filter((k) => k !== '844x390' && (cameras[k].plate.layout === 'portrait') === portrait)
    .sort((a, b) => distance(a) - distance(b));
  const id = split ? '844x390' : key,
    ref = cameras[id],
    uiRef = ui.views[id];
  const f = split ? 0 : distance(key) / (distance(key) + distance(next));
  const blend = (a: number, b: number) =>
    round(h * (((1 - f) * a) / ref.viewport[1] + (f * b) / cameras[next].viewport[1]));
  const deck = blend(ref.deck, cameras[next].deck),
    cx = Math.floor(w / 2);
  const [bx, by, bw, bh] = uiRef.primary;
  const buttonW = Math.min(
    bw,
    w - left - right - 24,
    split ? Math.max(186, (w - left - right) * 0.3) : w,
  );
  const buttonH = Math.max(48, round((bh * buttonW) / bw));
  const x = split ? Math.min(w - right - buttonW / 2 - 8, round(((bx + bw / 2) * w) / 844)) : cx;
  // Anchor the secondary action to the approved slot. Reserve the disclosure
  // before fitting the rig so a short screen never clips a control.
  const [, googleTop, googleWidth, googleHeight] = uiRef.google;
  const googleOffset = buttonH + googleTop - by - bh;
  const side = split ? round(buttonW) : Math.min(w - left - right - 16, 500);
  // The supporting line takes just over 22 em in Jersey 25.
  const label = Math.max(16, uiRef.guest[2] + 3),
    copy = Math.max(14, Math.min(uiRef.save[2] + 3, Math.floor(side / 22.5)));
  const lines = split ? 4 : side < 320 ? 3 : 2;
  const disclosureHeight = Math.ceil(copy * 1.05 * lines);
  const footer = googleOffset + googleHeight + 12 + disclosureHeight;
  const y = Math.max(top + 42, Math.min(h - bottom - footer, blend(by, ui.views[next].primary[1])));
  const depthY = y - round(((by - uiRef.depth[1]) * buttonH) / bh);
  const logoWidth = round(
    Math.min(uiRef.logo[2], (w - left - right) * (split ? 0.32 : 0.86), h * (split ? 0.67 : 0.42)),
  );
  const logoHeight = round((logoWidth * 38) / 145);
  const logoTop = Math.max(top + 4, blend(uiRef.logo[1], ui.views[next].logo[1]));
  const logoX = split ? Math.max(left + logoWidth / 2 + 6, round(w * 0.19)) : cx;
  const tagline = Math.min(uiRef.tagline[2], round(logoWidth * 0.088));
  const tagY = logoTop + logoHeight + round(tagline * 0.56);
  const rig = round(
    Math.min(
      blend(ref.rigRect[2], cameras[next].rigRect[2]),
      w * (portrait ? 0.56 : 0.36),
      split
        ? Math.min(x - buttonW / 2 - cx, cx - logoX - logoWidth / 2) * 1.45
        : Math.min(
            ((deck - tagY - tagline * 0.5 - 5) * 384) / 393,
            ((depthY - deck - 5) * 384) / 111,
          ),
    ),
  );
  const width =
      distance(id) === 0 && !top && !right && !left && !bottom ? ref.rigRect[2] : Math.max(64, rig),
    u = width / 384;
  const exact = distance(id) === 0;
  const pw = exact ? ref.plate.plateExtent[0] : portrait ? w : Math.max(w, round(h * 1.39));
  const scale = pw / (portrait ? 1024 : 1672),
    ph = exact ? ref.plate.plateExtent[1] : round(scale * (portrait ? 1536 : 941));
  const div = portrait ? (w < 500 ? 1 : 1.65) : Math.max(1.25, pw / 965);
  const [px, py] = exact
    ? ref.plate.plateOrigin
    : [round((w - pw) / 2), deck - round((portrait ? 778 : 420) * scale)];
  const box = exact ? ref.plate.boxFilter : [round(pw / div), round(ph / div)];
  const factor = pw / ref.plate.plateExtent[0];
  const point = ([x, y]: number[]) => [
    px + round((x - ref.plate.plateOrigin[0]) * factor),
    py + round((y - ref.plate.plateOrigin[1]) * factor),
  ];
  const mask = ref.plate.trimCenterRadiusFeather;
  const rock = Math.max(w / 960, h / 392);
  return {
    w,
    h,
    deck,
    cx,
    ref,
    width,
    u,
    portrait,
    split,
    point,
    factor,
    px,
    py,
    pw,
    ph,
    box,
    sun: [...point(mask), mask[2] * factor, mask[3] * factor],
    rockW: round(960 * rock),
    rockH: round(790 * rock),
    uiRef,
    buttonW: round(buttonW),
    buttonH,
    x: round(x),
    y,
    depthY,
    logoWidth,
    logoHeight,
    logoX: round(logoX),
    logoTop,
    tagline,
    tagY,
    label,
    side,
    googleY: y + googleOffset,
    footerGap: Math.min(
      uiRef.save[1] - googleTop - googleHeight - Math.ceil(copy / 2),
      h - bottom - y - footer + 8,
    ),
    googleWidth: Math.min(googleWidth, round(buttonW)),
    googleHeight,
    copy,
  };
}
export type Layout = ReturnType<typeof layout>;
