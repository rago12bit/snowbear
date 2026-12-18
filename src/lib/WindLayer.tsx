import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import { DomUtil } from 'leaflet';
import type { WindField } from './airflow';

export interface WindLayerProps {
  field: WindField;
  /** Streak colour at a place, at the moment being drawn. */
  colorAt?: (ms: number) => (lat: number, lon: number) => string;
  /** The moment to draw, read every frame so playback needn't re-render React. */
  getTime: () => number;
}

interface Particle {
  x: number;
  y: number;
  age: number;
  life: number;
}

/**
 * Wind as moving streaks, like a weather map: particles drift with the wind
 * and leave fading trails. Drawn on a canvas over the tiles and under the pins.
 */
export function WindLayer({ field, colorAt, getTime }: WindLayerProps) {
  const map = useMap();
  const props = useRef({ field, colorAt, getTime });
  props.current = { field, colorAt, getTime };

  useEffect(() => {
    const pane = map.getPane('wind') ?? map.createPane('wind');
    pane.style.zIndex = '350';
    pane.style.pointerEvents = 'none';
    // A pane between the tiles (200) and the lines and pins (400+).
    const canvas = document.createElement('canvas');
    canvas.style.position = 'absolute';
    canvas.style.left = '0';
    canvas.style.top = '0';
    canvas.style.pointerEvents = 'none';
    pane.appendChild(canvas);
    const ctx = canvas.getContext('2d')!;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let particles: Particle[] = [];
    let w = 0;
    let h = 0;
    let raf = 0;
    let moving = false;

    const spawn = (p?: Particle): Particle => {
      const q = p ?? { x: 0, y: 0, age: 0, life: 0 };
      q.x = Math.random() * w;
      q.y = Math.random() * h;
      q.age = 0;
      q.life = 40 + Math.random() * 60;
      return q;
    };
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
      // The pane shifts as the map pans; pin the canvas to the visible box.
      DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
      const count = Math.round(Math.min(900, (w * h) / 900));
      particles = Array.from({ length: count }, () => spawn());
    };
    size();

    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (moving) return;
      const ms = props.current.getTime();
      const wind = props.current.field(ms);
      const color = props.current.colorAt?.(ms);
      // Fade what's there so streaks leave tails.
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = 'rgba(0,0,0,0.9)';
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      for (const p of particles) {
        const ll = map.containerPointToLatLng([p.x, p.y]);
        const [u, v] = wind(ll.lat, ll.lng);
        // Same on-screen speed at any zoom, so the flow reads the same zoomed in or out.
        const nx = p.x + u * 0.8;
        const ny = p.y - v * 0.8;
        ctx.strokeStyle = color ? color(ll.lat, ll.lng) : 'rgba(31,42,55,0.55)';
        ctx.globalAlpha = Math.min(1, p.age / 8, (p.life - p.age) / 8) * 0.95;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(nx, ny);
        ctx.stroke();
        p.x = nx;
        p.y = ny;
        p.age++;
        if (p.age > p.life || p.x < 0 || p.y < 0 || p.x > w || p.y > h) spawn(p);
      }
      ctx.globalAlpha = 1;
    };

    const clear = () => {
      moving = true;
      ctx.clearRect(0, 0, w, h);
    };
    const settle = () => {
      moving = false;
      size();
    };
    map.on('movestart zoomstart', clear);
    map.on('moveend zoomend resize', settle);
    if (!reduce) raf = requestAnimationFrame(frame);
    else {
      // One still frame of short arrows-in-motion for people who'd rather not have animation.
      for (let i = 0; i < 12; i++) frame();
      cancelAnimationFrame(raf);
    }

    return () => {
      cancelAnimationFrame(raf);
      map.off('movestart zoomstart', clear);
      map.off('moveend zoomend resize', settle);
      canvas.remove();
    };
  }, [map]);

  return null;
}
