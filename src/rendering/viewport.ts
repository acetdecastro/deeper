import crustManifest from './crust.json';
import mantleManifest from './mantle.json';
import coreManifest from './core.json';
import type { EnvironmentId } from './assets';

// Frame the rig between the HUD and control strip. Only the sides expand.
export function viewport(
  width: number,
  height: number,
  dpr: number,
  rigWidth: number,
  rigHeight: number,
  visibleWidth = width,
) {
  const density = Math.min(
    dpr || 1,
    2,
    2560 / width,
    1600 / height,
    Math.sqrt(2400000 / (width * height)),
  );
  const w = Math.max(1, Math.round(width * density));
  const h = Math.max(1, Math.round(height * density));
  const visible = Math.round(visibleWidth * density);
  // Desktop draws behind both HUD and controls, even when those overlays are hidden.
  const panoramic = width >= 1280;
  const ground = panoramic
    ? Math.min(height * 0.78, height - 218) / height
    : width < height
      ? 0.66
      : 0.82;
  const available = panoramic ? Math.max(0.15, ground - 0.19) : ground - 0.18;
  const scale = Math.min((visible * 0.59) / rigWidth, (h * available) / rigHeight);
  return {
    w,
    h,
    visible,
    width,
    height,
    scale,
    density,
    labels: width >= 768 && visible / 2 - 100 * scale > 108 * density,
    x: Math.round(w / 2),
    y: Math.round(h * ground),
  };
}
export type Viewport = ReturnType<typeof viewport>;

export interface Placement {
  asset: string;
  x: number;
  y: number;
  z: number;
  opacity: number;
  frame?: number;
  count?: number;
  repeatY?: number;
  stepY?: number;
  when?: string;
}

interface ViewRegistration {
  native: number[];
  scale: number;
  displayWidth?: number;
  displayHeight?: number;
  cropLeft: number;
  cropTop: number;
  minerFeet: number[][];
  externalCastBeforeZ: number;
  template: string;
  overrides: Placement[];
}

interface EnvironmentManifest {
  views: Record<string, ViewRegistration>;
  templates: Record<string, Placement[]>;
}

const manifests: Record<EnvironmentId, EnvironmentManifest> = {
  crust: crustManifest as unknown as EnvironmentManifest,
  mantle: mantleManifest as unknown as EnvironmentManifest,
  core: coreManifest as unknown as EnvironmentManifest,
};

function roundEven(n: number) {
  return n % 2 === 0.5 ? Math.floor(n) : Math.round(n);
}

export function camera(width: number, height: number, env: EnvironmentId = 'crust') {
  const manifest = manifests[env];
  // Near-square splits can fit the full panoramic stage. Using the narrower
  // vault there would zoom the roof and impact point under the HUD.
  const minPanoramaWidth = 480;
  const maxPanoramaHeight = 560;
  const ratio = width / height;
  const portrait = ratio < minPanoramaWidth / maxPanoramaHeight;
  const key = width + 'x' + height;
  const exact = manifest.views[key];
  const base =
    exact ??
    (portrait
      ? ratio > 0.66
        ? manifest.views['768x1024']
        : manifest.views['390x844']
      : manifest.views['1440x900']);
  let [w, h] = base.native;
  let { scale, cropLeft, cropTop } = base;
  if (!exact) {
    // Fit both axes inside the exported art, including bleed for the 1px
    // downward impact shake. Capping h after choosing scale could leave gaps.
    const maxWidth = portrait ? 384 : env === 'core' ? 1024 : 944;
    const maxHeight = portrait ? 800 : maxPanoramaHeight;
    const overscanHeight = height + 2;
    const preferred = portrait
      ? Math.min(width / 335, height / 512)
      : Math.min(width / 640, height / 360);
    scale = Math.max(preferred, width / maxWidth, overscanHeight / maxHeight);
    w = Math.min(maxWidth, Math.max(portrait ? 335 : minPanoramaWidth, Math.ceil(width / scale)));
    h = Math.min(maxHeight, Math.max(360, Math.ceil(overscanHeight / scale)));
    cropLeft = Math.floor((roundEven(w * scale) - width) / 2);
    cropTop = Math.floor((roundEven(h * scale) - height) / 2);
  }
  const cx = Math.floor(w / 2),
    cy = Math.floor(h / 2);
  const placements: Placement[] = [...manifest.templates[base.template]];
  const dust = placements.find((p) => p.asset === 'dust');
  if (dust) {
    placements.splice(
      dust.z,
      1,
      ...Array.from({ length: dust.count! }, (_, i) => ({ ...dust, z: dust.z + i })),
    );
  }
  for (const item of base.overrides) placements[item.z] = item;
  if (!exact && env !== 'core') {
    const left = Math.max(365, cx + 8),
      right = Math.max(394, left);
    for (let i = 0; i < placements.length; i++) {
      const p = { ...placements[i] };
      placements[i] = p;
      if (p.asset === 'upper-vault') p.y = -Math.max(335, cy);
      if (p.asset === 'midground') p.y = -Math.max(211, cy);
      if (!portrait) {
        if (
          p.asset === 'wall-left' ||
          (p.x < -300 && ['aura', 'glint'].includes(p.asset)) ||
          (p.asset === 'chain' && p.x < -150)
        )
          p.x += 368 - left;
        if (p.asset === 'wall-right' || (p.x > 300 && ['aura', 'glint'].includes(p.asset)))
          p.x += right - 394;
      }
      if (p.asset === 'chain' && p.stepY && p.repeatY) {
        const bottom = p.y + p.repeatY * p.stepY;
        p.repeatY = Math.max(1, Math.ceil((bottom + cy) / p.stepY));
        p.y = bottom - p.repeatY * p.stepY;
      }
    }
  }
  const displayWidth = exact?.displayWidth ?? roundEven(w * scale);
  const displayHeight = exact?.displayHeight ?? roundEven(h * scale);
  return {
    w,
    h,
    cx,
    cy,
    placements,
    scale,
    cropLeft,
    cropTop,
    displayWidth,
    displayHeight,
    feet: base.minerFeet,
    split: base.externalCastBeforeZ,
    profile: base.template,
  };
}
export type Camera = ReturnType<typeof camera>;
