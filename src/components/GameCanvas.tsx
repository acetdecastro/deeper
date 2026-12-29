import { observeHud } from './hudLayout';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { getLayerForDepth } from '../game/progression/layers';
import { mountRenderer } from '../rendering/renderer';
import { useGameStore } from '../stores/gameStore';

export type Renderer = ReturnType<typeof mountRenderer>;

export function GameCanvas({
  active,
  renderer,
  cinematic,
}: {
  active: boolean;
  renderer: RefObject<Renderer>;
  cinematic: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const visible = useRef(active);
  useLayoutEffect(() => {
    visible.current = active;
  }, [active]);
  useLayoutEffect(() => {
    const scene = mountRenderer(
      canvas.current!,
      () => useGameStore.getState().droneLevel,
      () => getLayerForDepth(useGameStore.getState().confirmedGlobalDepthMeters).id === 'crust',
      canvas.current!.closest<HTMLElement>('main[inert]'),
    );
    if (!scene) return;
    renderer.current = scene;
    const disconnect = observeHud(canvas.current!);
    void document.fonts.ready.then(() => {
      if (renderer.current === scene) scene.invalidate();
    });
    scene.activity(useGameStore.getState().recentActivity);
    const unsubscribe = useGameStore.subscribe((state, prev) => {
      if (state.confirmedGlobalDepthMeters !== prev.confirmedGlobalDepthMeters) scene.invalidate();
      if (state.recentActivity !== prev.recentActivity) scene.activity(state.recentActivity);
      if (!visible.current || !prev.hydrated || state.isSecondaryTab) return;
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
      disconnect();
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
