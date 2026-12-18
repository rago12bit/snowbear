import { useEffect, useRef } from 'react';

/**
 * The sky behind every screen: pale ice blue, square pixel snow falling, a few
 * big flakes drifting, and stepped snow hills along the bottom edge. Fixed to
 * the window, so pages scroll over it.
 */
export function WinterBackdrop({ hills = true }: { hills?: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <div className="absolute inset-0 bg-[linear-gradient(180deg,#e3f2fd_0%,#cfe8fa_38%,#b6dbf6_78%,#a8d2f3_100%)]" />
      {FLAKES.map((f, i) => (
        <span key={i} className="flake-float absolute" style={{ left: f.x, top: f.y, animationDelay: `${-i * 1.7}s`, animationDuration: `${8 + (i % 4) * 2}s` }}>
          <Snowflake size={f.size} />
        </span>
      ))}
      <PixelSnow />
      {hills && <SnowHills className="absolute inset-x-0 bottom-0 h-[120px] w-full" />}
    </div>
  );
}

const FLAKES = [
  { x: '3%', y: '22%', size: 34 },
  { x: '57%', y: '30%', size: 44 },
  { x: '93%', y: '6%', size: 52 },
  { x: '68%', y: '70%', size: 30 },
  { x: '24%', y: '78%', size: 26 },
  { x: '40%', y: '9%', size: 22 },
  { x: '84%', y: '46%', size: 28 },
];

/** A six-armed flake in white with a cold blue edge. Our own drawing. */
export function Snowflake({ size = 32, className }: { size?: number; className?: string }) {
  const arm = 'M0 -20 V20 M0 -13 L-5 -18 M0 -13 L5 -18 M0 -6 L-7 -12 M0 -6 L7 -12 M0 13 L-5 18 M0 13 L5 18 M0 6 L-7 12 M0 6 L7 12';
  return (
    <svg width={size} height={size} viewBox="-24 -24 48 48" className={className}>
      {[0, 60, 120].map((r) => (
        <g key={r} transform={`rotate(${r})`}>
          <path d={arm} stroke="#3e7fd2" strokeWidth="5" strokeLinecap="square" fill="none" />
          <path d={arm} stroke="#ffffff" strokeWidth="2.4" strokeLinecap="square" fill="none" />
        </g>
      ))}
      <rect x="-3.5" y="-3.5" width="7" height="7" fill="#ffffff" stroke="#3e7fd2" strokeWidth="1.6" transform="rotate(45)" />
    </svg>
  );
}

/** Stepped, pixel-edged drifts of snow. */
export function SnowHills({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 1440 120" preserveAspectRatio="none" shapeRendering="crispEdges">
      <path
        d="M0 70 H60 V62 H120 V56 H200 V60 H260 V66 H340 V72 H420 V64 H500 V54 H560 V48 H640 V54 H700 V62 H780 V70 H860 V66 H940 V58 H1000 V50 H1080 V44 H1140 V50 H1200 V58 H1280 V64 H1360 V58 H1440 V120 H0 Z"
        fill="#e4f1fb"
      />
      <path
        d="M0 92 H80 V86 H160 V80 H240 V84 H320 V90 H420 V96 H520 V90 H600 V84 H700 V80 H780 V86 H880 V92 H980 V88 H1060 V80 H1160 V76 H1240 V82 H1340 V88 H1440 V120 H0 Z"
        fill="#ffffff"
      />
      <path d="M0 116 H1440 V120 H0 Z" fill="#dcebf8" />
    </svg>
  );
}

/** Square flakes of a few sizes, drifting down. Still when less motion is asked for. */
function PixelSnow() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    let w = 0;
    let h = 0;
    let flakes: { x: number; y: number; s: number; v: number; d: number; a: number }[] = [];
    const seed = () => {
      const n = Math.min(220, Math.round((w * h) / 8000));
      flakes = Array.from({ length: n }, () => {
        const s = [2, 2, 3, 3, 4, 5][Math.floor(Math.random() * 6)];
        return { x: Math.random() * w, y: Math.random() * h, s, v: 0.15 + s * 0.09 + Math.random() * 0.2, d: Math.random() * Math.PI * 2, a: 0.55 + Math.random() * 0.45 };
      });
    };
    const resize = () => {
      const dpr = Math.min(2, devicePixelRatio || 1);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        ctx.fillStyle = `rgba(255,255,255,${f.a})`;
        ctx.fillRect(Math.round(f.x), Math.round(f.y), f.s, f.s);
      }
    };
    resize();
    const obs = new ResizeObserver(resize);
    obs.observe(canvas);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      draw();
      return () => obs.disconnect();
    }
    let raf = 0;
    let last = performance.now();
    const frame = (ms: number) => {
      const dt = Math.min(3, (ms - last) / 16.7);
      last = ms;
      for (const f of flakes) {
        f.y += f.v * dt;
        f.x += Math.sin(ms / 1800 + f.d) * 0.25 * dt;
        if (f.y > h + 6) {
          f.y = -6;
          f.x = Math.random() * w;
        }
      }
      draw();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    // A hidden tab needn't keep drawing.
    const vis = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };
    document.addEventListener('visibilitychange', vis);
    return () => {
      cancelAnimationFrame(raf);
      obs.disconnect();
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);
  return <canvas ref={ref} className="absolute inset-0 h-full w-full" />;
}
