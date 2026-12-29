import type { camera, Viewport } from './viewport';

// The prepared surface can outlive a layer change while new assets load.
interface Projection {
  view: Viewport;
  registration: ReturnType<typeof camera> | undefined;
  ledge: number | undefined;
}

const projections = new WeakMap<HTMLCanvasElement, Projection>();
export const projectionFor = (canvas: HTMLCanvasElement) => projections.get(canvas);

export function publishProjection(canvas: HTMLCanvasElement, projection: Projection) {
  projections.set(canvas, projection);
  canvas.dispatchEvent(new Event('projectionchange'));
}
