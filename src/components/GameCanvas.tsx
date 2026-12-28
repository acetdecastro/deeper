import { useLayoutEffect, useRef, type RefObject } from 'react';
import { getLayerForDepth } from '../game/progression/layers';
import { mountRenderer } from '../rendering/renderer';
import { useGameStore } from '../stores/gameStore';

export type Renderer = ReturnType<typeof mountRenderer>;

export function GameCanvas({
  renderer,
  cinematic,
}: {
  renderer: RefObject<Renderer>;
  cinematic: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const scene = mountRenderer(canvas.current!, () => useGameStore.getState().droneLevel);
    if (!scene) return;
    renderer.current = scene;
    const unsubscribe = useGameStore.subscribe((state, prev) => {
      if (!prev.hydrated || state.isSecondaryTab) return;
      if (state.lastAcceptedSummary !== prev.lastAcceptedSummary) scene.feedback('sync');
      if (
        state.drillLevel > prev.drillLevel ||
        state.droneLevel > prev.droneLevel ||
        state.capacitorLevel > prev.capacitorLevel
      )
        scene.feedback('upgrade');
      if (
        state.confirmedGlobalDepthMeters !== prev.confirmedGlobalDepthMeters &&
        getLayerForDepth(state.confirmedGlobalDepthMeters).id !==
          getLayerForDepth(prev.confirmedGlobalDepthMeters).id
      ) {
        scene.feedback('breakthrough');
      }
    });
    return () => {
      renderer.current = undefined;
      unsubscribe();
      scene.dispose();
    };
  }, [renderer]);
  useLayoutEffect(() => {
    renderer.current?.setCinematic(cinematic);
  }, [renderer, cinematic]);
  return (
    <div className="cavern">
      <canvas ref={canvas} aria-hidden="true" />
    </div>
  );
}
