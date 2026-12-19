import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import { DomUtil } from 'leaflet';
import { valueAtSmooth, type HourValue } from '../../shared/forecast';

export interface FogLayerProps {
  /** The stations to draw fog around. */
  spots: { name: string; lat: number; lon: number }[];
  /** Hourly forecast visibility in metres, by station name. */
  series: Record<string, HourValue[] | undefined>;
  /** The moment to draw, read every frame so playback needn't re-render React. */
  getTime: () => number;
}

/** How opaque the haze is at a visibility: none past 1.5 km, near-white under 50 m. */
export function fogOpacity(vis: number): number {
  if (vis >= 1500) return 0;
  // Log scale: each halving of visibility thickens it about the same amount.
  const t = Math.log(1500 / Math.max(vis, 30)) / Math.log(1500 / 30);
  return Math.round(Math.min(0.85, 0.22 + t * 0.66) * 100) / 100;
}

/** How far the haze spreads around a station, km: thick fog sits over a wide stretch of the plains. */
const spreadKm = (vis: number) => (vis < 200 ? 150 : vis < 500 ? 115 : 85);

// A few soft puffs per station, offset so the haze isn't a perfect circle.
const PUFFS = [
  { dx: 0, dy: 0, r: 1, speed: 0.00011 },
  { dx: 0.5, dy: -0.3, r: 0.7, speed: 0.00017 },
  { dx: -0.5, dy: 0.25, r: 0.72, speed: 0.00013 },
  { dx: -0.1, dy: -0.5, r: 0.6, speed: 0.00021 },
  { dx: 0.15, dy: 0.5, r: 0.6, speed: 0.00019 },
];

/**
 * Fog as drifting haze around each station, thick where the forecast says
 * visibility is low at the moment shown. Drawn on a canvas over the tiles and
 * under the lines and pins, so trains and stations stay readable through it.
 */
export function FogLayer({ spots, series, getTime }: FogLayerProps) {
  const map = useMap();
  const props = useRef({ spots, series, getTime });
  props.current = { spots, series, getTime };

  useEffect(() => {
    const pane = map.getPane('fog') ?? map.createPane('fog');
    pane.style.zIndex = '345';
    pane.style.pointerEvents = 'none';
    const canvas = document.createElement('canvas');
    canvas.style.position = 'absolute';
    canvas.style.left = '0';
    canvas.style.top = '0';
    canvas.style.pointerEvents = 'none';
    pane.appendChild(canvas);
    const ctx = canvas.getContext('2d')!;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let w = 0;
    let h = 0;
    let raf = 0;
    let moving = false;

    const size = () => {
      const s = map.getSize();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = s.x;
      h = s.y;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
    };
    size();

    const draw = (clock: number) => {
      ctx.clearRect(0, 0, w, h);
      if (moving) return;
      const { spots, series, getTime } = props.current;
      const ms = getTime();
      for (const s of spots) {
        const hours = series[s.name];
        if (!hours?.length) continue;
        const vis = valueAtSmooth(hours, ms);
        if (vis === undefined) continue;
        const alpha = fogOpacity(vis);
        if (alpha <= 0) continue;
        const c = map.latLngToContainerPoint([s.lat, s.lon]);
        const edge = map.latLngToContainerPoint([s.lat + spreadKm(vis) / 111, s.lon]);
        const r = Math.max(46, Math.abs(c.y - edge.y));
        // Each station drifts on its own phase, so neighbours don't pulse together.
        const phase = (s.lat * 13 + s.lon * 7) % 6.28;
        for (const p of PUFFS) {
          const sway = reduce ? 0 : Math.sin(clock * p.speed + phase) * 0.12;
          const x = c.x + (p.dx + sway) * r;
          const y = c.y + (p.dy - sway * 0.6) * r;
          const pr = p.r * r;
          const g = ctx.createRadialGradient(x, y, pr * 0.1, x, y, pr);
          // Grey-blue rather than white, so it reads as a veil over the pale map.
          g.addColorStop(0, `rgba(176, 190, 208, ${alpha})`);
          g.addColorStop(0.5, `rgba(196, 208, 222, ${alpha * 0.7})`);
          g.addColorStop(1, 'rgba(214, 224, 236, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, pr, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    const frame = (clock: number) => {
      raf = requestAnimationFrame(frame);
      draw(clock);
    };
    const clear = () => {
      moving = true;
      ctx.clearRect(0, 0, w, h);
    };
    const settle = () => {
      moving = false;
      size();
      if (reduce) draw(0);
    };
    map.on('movestart zoomstart', clear);
    map.on('moveend zoomend resize', settle);
    // With reduced motion the haze still follows the slider, without drifting.
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      map.off('movestart zoomstart', clear);
      map.off('moveend zoomend resize', settle);
      canvas.remove();
    };
  }, [map]);

  return null;
}
