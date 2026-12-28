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
  const ground = panoramic ? Math.min(height * 0.78, height - 218) / height : 0.9;
  const available = panoramic ? Math.max(0.15, ground - 0.19) : 0.82;
  const scale = Math.min((visible * 0.59) / rigWidth, (h * available) / rigHeight);
  return {
    w,
    h,
    visible,
    scale,
    density,
    labels: width >= 768 && visible / 2 - 100 * scale > 108 * density,
    x: Math.round(w / 2),
    y: Math.round(h * ground),
  };
}
export type Viewport = ReturnType<typeof viewport>;
