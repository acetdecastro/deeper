import mantleManifest from './mantle.json';
import { envAssetKey, mantleTextures, type Art } from './assets';
import type { Camera, Placement, Viewport } from './viewport';

type Brush = CanvasRenderingContext2D;
const tau = Math.PI * 2;
const LOOP_MS = mantleManifest.loopMs;
const BASE_FILL = mantleManifest.base;
const FISSURE_OFFSETS = mantleManifest.mantleEffects['fissure-emission'].phaseOffsetsMs;
const LAVA_OFFSETS = mantleManifest.mantleEffects['lava-flow'].phaseOffsetsMs;
const STEAM_OFFSETS = mantleManifest.mantleEffects.steam.phaseOffsetsMs;

function buffer(w: number, h: number) {
  const surface = document.createElement('canvas');
  surface.width = w;
  surface.height = h;
  const ctx = surface.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  return ctx;
}

export function liftTravel(t: number) {
  const u = Math.max(0, Math.min(1, (t - 0.15) / 0.22, (0.88 - t) / 0.22));
  return Math.round(54 * u * u * (3 - 2 * u));
}

export function mantle(camera: Camera, view: Viewport, art: Art, unlit: boolean) {
  const { w, h, cx, cy, split, placements } = camera;
  const stage = buffer(w * 2, h * 2);
  stage.setTransform(2, 0, 0, 2, cx * 2, cy * 2);

  // Cache the contiguous static obsidian cathedral geology at native resolution.
  const start = placements.findIndex((p) => p.asset === 'excavation' || p.asset === 'midground');
  const end = placements.findIndex((p) => p.asset === 'aura');
  const rock = buffer(w, h);
  rock.translate(cx, cy);
  const counts: Record<string, number> = {};
  const items = placements.map((p) => {
    const index = counts[p.asset] ?? 0;
    counts[p.asset] = index + 1;
    return {
      ...p,
      index,
      image: art.get(envAssetKey('mantle', p.asset)),
      ...mantleTextures[p.asset],
    };
  });

  function tile(c: Brush, p: Placement, image: HTMLImageElement) {
    c.globalAlpha = p.opacity;
    for (let i = 0; i < (p.repeatY ?? 1); i++) c.drawImage(image, p.x, p.y + i * (p.stepY ?? 0));
  }

  for (let i = start; i < end; i++) {
    const item = items[i];
    if (!item.image) continue;
    if (unlit && (item.effects || item.asset === 'track-shadow')) continue;
    tile(rock, item, item.image);
  }

  function paint(from: number, to: number, ms: number, reduced: boolean, active: boolean) {
    const t = reduced ? 0 : (ms % LOOP_MS) / LOOP_MS;
    const phase = t * tau;
    const drift = Math.sin(phase);
    const travel = liftTravel(t);
    for (let i = from; i < to; i++) {
      if (i === start) {
        stage.globalAlpha = 1;
        stage.drawImage(rock.canvas, -cx, -cy);
        i = end - 1;
        continue;
      }
      const p = items[i];
      if (!p.image) continue;
      if ((p.effects && unlit) || (unlit && p.asset === 'track-shadow') || (p.when && !active)) {
        continue;
      }
      let { x, y, opacity, frame = 0 } = p;
      const { image, index: j, width, height } = p;
      switch (p.asset) {
        case 'upper-vault':
        case 'far-cavern':
          x += Math.round(3 * drift);
          break;
        case 'industrial-far':
          x += Math.round(2 * drift);
          break;
        case 'rope':
          stage.globalAlpha = opacity;
          stage.drawImage(image, x + Math.round(2 * drift), y, width, p.repeatY! + travel);
          continue;
        case 'lift':
          x += Math.round(2 * drift);
          y += travel;
          break;
        case 'beacon':
          x += Math.round(2 * drift);
          if (j === 4) y += travel;
          if (!reduced) frame = (frame + Math.floor(ms / (j % 2 ? 440 : 660))) % 4;
          break;
        case 'fissure-emission': {
          const offsetMs = FISSURE_OFFSETS[j] ?? 0;
          if (reduced) {
            frame = 0;
          } else {
            frame = Math.floor((ms + offsetMs) / 660) % 4;
            opacity *= 0.72 + 0.28 * Math.sin((tau * (ms + offsetMs)) / 4400);
          }
          break;
        }
        case 'lava-flow': {
          const offsetMs = LAVA_OFFSETS[j] ?? 0;
          frame = reduced ? 0 : Math.floor((ms + offsetMs) / 550) % 4;
          break;
        }
        case 'steam': {
          if (reduced) continue;
          const offsetMs = STEAM_OFFSETS[j] ?? 0;
          const u = ((ms + offsetMs) % 1920) / 1920;
          y -= Math.round(8 * u);
          opacity *= Math.sin(Math.PI * u);
          frame = Math.floor((ms + offsetMs) / 480) % 4;
          break;
        }
        case 'ember': {
          if (reduced) continue;
          const offsetMs = j * 352;
          const u = ((ms + offsetMs) % 3520) / 3520;
          x += Math.round(3 * Math.sin(tau * u + j));
          y -= Math.round(26 * u);
          opacity *= 0.85 * Math.sin(Math.PI * u);
          frame = Math.floor((ms + offsetMs) / 240) % 4;
          break;
        }
        case 'dust': {
          if (reduced) continue;
          const u = (t + j * 0.618034) % 1;
          x = Math.round(((131 * j) % 577) - 288 + 7 * Math.sin(tau * u));
          y = Math.round(-200 + ((59 * j) % 230) + 96 * u);
          opacity = Math.sin(Math.PI * u) ** 2;
          frame = Math.floor(4 * u);
          break;
        }
        case 'chain':
          tile(stage, p, image);
          continue;
        case 'lighting':
          opacity = reduced ? opacity : 0.8 + 0.18 * Math.sin(11 * phase + j);
          break;
        case 'flame':
          if (!reduced) frame = (Math.floor(ms / 138.95) + j) % 4;
          break;
        case 'glint': {
          const u = (2 * t + 0.25 + j * 0.38197) % 1;
          if (reduced || u >= 0.045) continue;
          frame = Math.floor((4 * u) / 0.045);
          opacity = Math.sin((Math.PI * u) / 0.045);
          break;
        }
        case 'contact':
          opacity = active ? mantleManifest.contactOpacity.digging : mantleManifest.contactOpacity.idle;
          break;
        case 'impact-light':
          opacity = 0.93 + 0.07 * Math.sin(24 * phase);
          break;
        case 'strike':
          frame = Math.floor(ms / 73.33) % 4;
          break;
        case 'chip': {
          const u = (ms / 440 + j * 0.19) % 1;
          x = Math.round((j % 2 ? 1 : -1) * (8 + u * (37 + 3 * j)));
          y = Math.round(112 - 4 * u * (1 - u) * (34 + 3 * j));
          opacity = 1 - u;
          frame = Math.floor(4 * u);
          break;
        }
      }
      stage.globalAlpha = opacity;
      stage.drawImage(image, frame * width, 0, width, height, x, y, width, height);
    }
    stage.globalAlpha = 1;
  }

  return {
    stage,
    behind(ms: number, reduced: boolean) {
      stage.setTransform(2, 0, 0, 2, cx * 2, cy * 2);
      stage.fillStyle = BASE_FILL;
      stage.fillRect(-cx, -cy, w, h);
      paint(0, split, ms, reduced, false);
    },
    front(ms: number, reduced: boolean, active: boolean) {
      paint(split, items.length, ms, reduced, active);
    },
    present(c: Brush, shake: number) {
      const sx = view.w / view.width,
        sy = view.h / view.height;
      c.setTransform(sx, 0, 0, sy, 0, 0);
      c.imageSmoothingEnabled = false;
      c.fillStyle = BASE_FILL;
      c.fillRect(0, 0, view.width, view.height);
      c.drawImage(
        stage.canvas,
        -camera.cropLeft,
        -camera.cropTop + shake,
        camera.displayWidth,
        camera.displayHeight,
      );
    },
  };
}
