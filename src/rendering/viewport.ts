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
  const scale = Math.min((visible * 0.59) / rigWidth, (h * 0.82) / rigHeight);
  return { w, h, visible, scale, x: Math.round(w / 2), y: Math.round(h * 0.9) };
}
export type Viewport = ReturnType<typeof viewport>;
