import { useEffect, useRef } from 'react';

/**
 * The sky behind every screen: pale ice blue, round snow falling, a few
 * big flakes drifting, and stepped snow hills along the bottom edge. Fixed to
 * the window, so pages scroll over it.
 */
export function WinterBackdrop({ hills = true }: { hills?: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <div className="absolute inset-0 bg-[linear-gradient(180deg,#e3f2fd_0%,#cfe8fa_38%,#b6dbf6_78%,#a8d2f3_100%)]" />
      {FLAKES.map((f, i) => (
        <span key={i} className={f.corner ? 'flake-float absolute' : 'flake-float absolute hidden lg:block'} style={{ left: f.x, top: f.y, animationDelay: `${-i * 1.7}s`, animationDuration: `${8 + (i % 4) * 2}s` }}>
          <Snowflake size={f.size} />
        </span>
      ))}
      <PixelSnow />
      {hills && <SnowHills className="absolute inset-x-0 bottom-0 h-[120px] w-full" />}
    </div>
  );
}

// On a phone the text runs edge to edge, so only the corner flake stays clear of it.
const FLAKES: { x: string; y: string; size: number; corner?: boolean }[] = [
  { x: '3%', y: '22%', size: 34 },
  { x: '57%', y: '12%', size: 44 },
  { x: '93%', y: '6%', size: 52, corner: true },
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

/** Soft, rolling drifts of snow, with a cool shadow where one bank meets the next. */
export function SnowHills({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 1440 120" preserveAspectRatio="none">
      <defs>
        <linearGradient id="sh-front" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#eaf3fb" />
        </linearGradient>
      </defs>
      <path d="M0 62 C 110 40, 230 42, 350 56 S 590 82, 720 64 S 950 32, 1080 44 S 1320 72, 1440 50 V120 H0 Z" fill="#e3f0fa" />
      <path d="M0 62 C 110 40, 230 42, 350 56 S 590 82, 720 64 S 950 32, 1080 44 S 1320 72, 1440 50" fill="none" stroke="#ffffff" strokeWidth="2" strokeOpacity="0.9" />
      <path d="M0 86 C 160 68, 300 72, 440 84 S 700 100, 860 82 S 1120 64, 1260 76 S 1400 90, 1440 82 V120 H0 Z" fill="#cfe3f4" />
      <path d="M0 91 C 160 73, 300 77, 440 89 S 700 105, 860 87 S 1120 69, 1260 81 S 1400 95, 1440 87 V120 H0 Z" fill="url(#sh-front)" />
    </svg>
  );
}

/** Round flakes of a few sizes, drifting down. Still when less motion is asked for. */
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
        const r = [1, 1.3, 1.6, 2, 2.4, 3][Math.floor(Math.random() * 6)];
        // Bigger flakes are nearer, so they fall faster.
        return { x: Math.random() * w, y: Math.random() * h, s: r, v: 0.35 + r * 0.25 + Math.random() * 0.3, d: Math.random() * Math.PI * 2, a: 0.6 + Math.random() * 0.4 };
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
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.s, 0, Math.PI * 2);
        ctx.fill();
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
        f.x += Math.sin(ms / 1500 + f.d) * 0.35 * dt;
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
