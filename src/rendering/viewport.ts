// Frame the rig between the HUD and control strip. Only the sides expand.
export function viewport(width: number, height: number, dpr: number, rigWidth: number, rigHeight: number) {
  const density = Math.min(dpr || 1, 2, 2560 / width, 1600 / height, Math.sqrt(2400000 / (width * height)));
  const w = Math.max(1, Math.round(width * density));
  const h = Math.max(1, Math.round(height * density));
  const scale = Math.min(w * 0.59 / rigWidth, h * 0.82 / rigHeight);
  return { w, h, scale, x: Math.round(w / 2), y: Math.round(h * 0.90) };
}
export type Viewport = ReturnType<typeof viewport>;
