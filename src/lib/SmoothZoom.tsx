import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMap } from 'react-leaflet';
import type { Point } from 'leaflet';

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/**
 * Wheel and trackpad zoom that glides: each wheel event moves a target zoom,
 * and every frame the map eases toward it around the point under the pointer,
 * instead of Leaflet's whole-step jumps.
 *
 * `cooperative` is for a map inside a scrolling page: a plain scroll scrolls
 * the page, and a pinch (which browsers send as ctrl + wheel) or ⌘/Ctrl +
 * scroll zooms the map, with a hint saying so.
 */
export function SmoothZoom({ cooperative = false }: { cooperative?: boolean }) {
  const map = useMap();
  const [hint, setHint] = useState(false);

  useEffect(() => {
    const el = map.getContainer();
    let target = map.getZoom();
    let around: Point | null = null;
    let raf = 0;
    let hintTimer = 0;
    // Someone else moved the zoom (buttons, a fit, a pinch): start from there.
    const sync = () => {
      if (!raf) target = map.getZoom();
    };
    map.on('zoomend', sync);

    const step = () => {
      const z = map.getZoom();
      const next = z + (target - z) * 0.28;
      if (Math.abs(target - z) < 0.002) {
        map.setZoomAround(around!, target, { animate: false });
        raf = 0;
        map.fire('moveend');
        return;
      }
      map.setZoomAround(around!, next, { animate: false });
      raf = requestAnimationFrame(step);
    };

    const onWheel = (e: WheelEvent) => {
      const zooming = e.ctrlKey || e.metaKey;
      if (cooperative && !zooming) {
        setHint(true);
        clearTimeout(hintTimer);
        hintTimer = window.setTimeout(() => setHint(false), 1400);
        return; // the page scrolls as usual
      }
      e.preventDefault();
      setHint(false);
      const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      // A trackpad pinch sends small steps with ctrl held; a mouse wheel sends big ones.
      const rate = e.ctrlKey ? 0.012 : 0.0028;
      const delta = Math.max(-1.2, Math.min(1.2, -px * rate));
      target = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), (raf ? target : map.getZoom()) + delta));
      around = map.mouseEventToContainerPoint(e as unknown as MouseEvent);
      if (!raf) raf = requestAnimationFrame(step);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      map.off('zoomend', sync);
      cancelAnimationFrame(raf);
      clearTimeout(hintTimer);
    };
  }, [map, cooperative]);

  return createPortal(
    <div className={`zoom-hint${hint ? ' is-on' : ''}`} aria-hidden>
      <span>{MAC ? 'Pinch, or hold ⌘ while scrolling, to zoom the map' : 'Hold Ctrl while scrolling to zoom the map'}</span>
    </div>,
    map.getContainer(),
  );
}
