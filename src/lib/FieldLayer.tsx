import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import { DomUtil } from 'leaflet';
import { haversineKm } from '../../shared/air';

export interface FieldPoint {
  lat: number;
  lon: number;
  value: number;
}

export interface Halo {
  lat: number;
  lon: number;
  /** How far the glow reaches, km. */
  km: number;
  /** Hex colour. */
  color: string;
  /** Opacity at the centre, 0 to 1. */
  strength: number;
}

export interface FieldLayerProps {
  /** Readings blended into one wash: each spot of map takes the distance-weighted value of those near it. */
  points?: FieldPoint[];
  /** Colour (hex) for a blended value. */
  color?: (value: number) => string;
  /** The wash fades out this far (km) from the nearest reading, so it never claims more than the readings know. */
  reachKm?: number;
  /** Opacity next to a reading. */
  opacity?: number;
  halos?: Halo[];
}

/** One cell of the wash every this many pixels; the browser smooths between them. */
const CELL = 6;

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/**
 * The value at a place, blended from readings by inverse square distance, and
 * how far that place is from the nearest reading.
 */
export function blendAt(points: FieldPoint[], lat: number, lon: number): { value: number; nearestKm: number } | null {
  if (!points.length) return null;
  let sum = 0;
  let weights = 0;
  let nearest = Infinity;
  for (const p of points) {
    const d = haversineKm({ lat, lon }, { lat: p.lat, lon: p.lon });
    nearest = Math.min(nearest, d);
    const w = 1 / Math.max(0.25, d) ** 2;
    sum += w * p.value;
    weights += w;
  }
  return { value: sum / weights, nearestKm: nearest };
}

/**
 * A soft colour field under the pins: readings blended across the map, and
 * glows around places that need attention. Drawn on a canvas over the tiles,
 * redrawn when the map stops moving or the data changes.
 */
export function FieldLayer(props: FieldLayerProps) {
  const map = useMap();
  const latest = useRef(props);
  latest.current = props;
  const redraw = useRef<() => void>(() => {});

  useEffect(() => {
    const pane = map.getPane('field') ?? map.createPane('field');
    pane.style.zIndex = '340';
    pane.style.pointerEvents = 'none';
    const canvas = document.createElement('canvas');
    canvas.style.position = 'absolute';
    canvas.style.pointerEvents = 'none';
    canvas.style.transition = 'opacity 200ms';
    pane.appendChild(canvas);
    const ctx = canvas.getContext('2d')!;
    const off = document.createElement('canvas');
    const offCtx = off.getContext('2d')!;

    const draw = () => {
      const { points = [], color, reachKm = 4, opacity = 0.35, halos = [] } = latest.current;
      const s = map.getSize();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = s.x * dpr;
      canvas.height = s.y * dpr;
      canvas.style.width = `${s.x}px`;
      canvas.style.height = `${s.y}px`;
      DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, s.x, s.y);
      // A hidden tab's map has no size yet: nothing to draw until it shows.
      if (s.x <= 0 || s.y <= 0) return;

      if (points.length && color) {
        const cw = Math.ceil(s.x / CELL);
        const ch = Math.ceil(s.y / CELL);
        off.width = cw;
        off.height = ch;
        const img = offCtx.createImageData(cw, ch);
        const cache = new Map<string, [number, number, number]>();
        for (let y = 0; y < ch; y++) {
          for (let x = 0; x < cw; x++) {
            const at = map.containerPointToLatLng([x * CELL + CELL / 2, y * CELL + CELL / 2]);
            const b = blendAt(points, at.lat, at.lng);
            if (!b) continue;
            const a = opacity * Math.exp(-((b.nearestKm / reachKm) ** 2));
            if (a < 0.02) continue;
            const hex = color(b.value);
            const c = cache.get(hex) ?? rgb(hex);
            cache.set(hex, c);
            const i = (y * cw + x) * 4;
            img.data[i] = c[0];
            img.data[i + 1] = c[1];
            img.data[i + 2] = c[2];
            img.data[i + 3] = Math.round(a * 255);
          }
        }
        offCtx.putImageData(img, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(off, 0, 0, cw * CELL, ch * CELL);
      }

      for (const h of halos) {
        const c = map.latLngToContainerPoint([h.lat, h.lon]);
        const edge = map.latLngToContainerPoint([h.lat + h.km / 111, h.lon]);
        const r = Math.max(24, Math.abs(c.y - edge.y));
        if (c.x < -r || c.y < -r || c.x > s.x + r || c.y > s.y + r) continue;
        const [R, G, B] = rgb(h.color);
        const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
        g.addColorStop(0, `rgba(${R}, ${G}, ${B}, ${h.strength})`);
        g.addColorStop(0.45, `rgba(${R}, ${G}, ${B}, ${h.strength * 0.45})`);
        g.addColorStop(1, `rgba(${R}, ${G}, ${B}, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      canvas.style.opacity = '1';
    };
    redraw.current = draw;

    // Panning carries the canvas along with the map; zooming would stretch it, so it fades and redraws.
    const hide = () => {
      canvas.style.opacity = '0';
    };
    map.on('zoomstart', hide);
    map.on('moveend zoomend resize', draw);
    draw();
    return () => {
      map.off('zoomstart', hide);
      map.off('moveend zoomend resize', draw);
      canvas.remove();
    };
  }, [map]);

  const key = JSON.stringify([props.points, props.halos, props.reachKm, props.opacity]);
  useEffect(() => {
    redraw.current();
  }, [key]);

  return null;
}
