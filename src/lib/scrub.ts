import { useRef, type PointerEvent } from 'react';

/**
 * Pointer handling for a horizontal scrubber (a chart or timeline you drag
 * across), that never fights page scrolling:
 * - mouse and pen: press and drag; merely passing over it does nothing, so
 *   scrolling the page with the wheel can't move it;
 * - touch: a sideways drag scrubs, an up-down swipe scrolls the page
 *   (pair with `touch-action: pan-y`), and a tap picks that spot.
 * Moves are batched to one per frame.
 */
export function useScrub({ onStart, onPick, onEnd }: { onStart?: () => void; onPick: (clientX: number) => void; onEnd?: () => void }) {
  const state = useRef<{ id: number; x: number; y: number; active: boolean } | null>(null);
  const frame = useRef<number | null>(null);
  const lastX = useRef(0);

  const pick = (clientX: number) => {
    lastX.current = clientX;
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      onPick(lastX.current);
    });
  };
  const begin = (e: PointerEvent<Element>) => {
    state.current = { id: e.pointerId, x: e.clientX, y: e.clientY, active: true };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone; the pick below still counts.
    }
    onStart?.();
    onPick(e.clientX);
  };
  const finish = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    const was = state.current?.active;
    state.current = null;
    if (was) onEnd?.();
  };

  return {
    onPointerDown: (e: PointerEvent<Element>) => {
      if (e.pointerType === 'touch') state.current = { id: e.pointerId, x: e.clientX, y: e.clientY, active: false };
      else if (e.button === 0) begin(e);
    },
    onPointerMove: (e: PointerEvent<Element>) => {
      const s = state.current;
      if (!s || s.id !== e.pointerId) return;
      if (s.active) return pick(e.clientX);
      // Touch: only a clearly sideways drag scrubs.
      const dx = Math.abs(e.clientX - s.x);
      const dy = Math.abs(e.clientY - s.y);
      if (dy > 8 && dy >= dx) state.current = null;
      else if (dx > 8 && dx > dy * 1.2) begin(e);
    },
    onPointerUp: (e: PointerEvent<Element>) => {
      const s = state.current;
      // A touch that never moved is a tap: pick that spot.
      if (s && !s.active && s.id === e.pointerId) {
        onStart?.();
        onPick(e.clientX);
        onEnd?.();
        state.current = null;
        return;
      }
      finish();
    },
    onPointerCancel: finish,
  };
}
