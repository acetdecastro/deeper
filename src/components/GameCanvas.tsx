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
    const scene = mountRenderer(
      canvas.current!,
      () => useGameStore.getState().droneLevel,
      () => getLayerForDepth(useGameStore.getState().confirmedGlobalDepthMeters).id === 'crust',
    );
    if (!scene) return;
    renderer.current = scene;
    scene.activity(useGameStore.getState().recentActivity);
    const unsubscribe = useGameStore.subscribe((state, prev) => {
      if (state.confirmedGlobalDepthMeters !== prev.confirmedGlobalDepthMeters) scene.invalidate();
      if (state.recentActivity !== prev.recentActivity) scene.activity(state.recentActivity);
      if (!prev.hydrated || state.isSecondaryTab) return;
      if (state.lastAcceptedSummary !== prev.lastAcceptedSummary) scene.feedback('sync');
      if (
        state.drillLevel > prev.drillLevel ||
        state.droneLevel > prev.droneLevel ||
        state.capacitorLevel > prev.capacitorLevel
      )
        scene.feedback('upgrade');
      if (
        (prev.worldUpdatedAt !== null || state.lastAcceptedSummary !== prev.lastAcceptedSummary) &&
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
