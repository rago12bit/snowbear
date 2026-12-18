import { useEffect, useRef } from 'react';

/**
 * The home screen's backdrop: a winter night over the ice, aurora overhead,
 * floes on dark water and a polar bear keeping watch. Drawn in SVG so it is
 * sharp at any size; the snow is a light canvas on top.
 */
export function PolarScene({ className }: { className?: string }) {
  return (
    <div className={className} aria-hidden>
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1200 520" preserveAspectRatio="xMidYMax slice">
        <defs>
          <linearGradient id="ps-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#081d36" />
            <stop offset="0.55" stopColor="#123a63" />
            <stop offset="1" stopColor="#2a6496" />
          </linearGradient>
          <linearGradient id="ps-aurora" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#7fe3d4" stopOpacity="0" />
            <stop offset="0.35" stopColor="#7fe3d4" stopOpacity="0.55" />
            <stop offset="0.7" stopColor="#8fb8ff" stopOpacity="0.4" />
            <stop offset="1" stopColor="#8fb8ff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="ps-sea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#1c4f7c" />
            <stop offset="1" stopColor="#0b2747" />
          </linearGradient>
          <linearGradient id="ps-ice" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset="1" stopColor="#dcecf8" />
          </linearGradient>
          <filter id="ps-blur" x="-20%" y="-50%" width="140%" height="200%">
            <feGaussianBlur stdDeviation="18" />
          </filter>
        </defs>

        <rect width="1200" height="520" fill="url(#ps-sky)" />
        {/* stars */}
        {STARS.map(([x, y, r], i) => (
          <circle key={i} cx={x} cy={y} r={r} fill="#e8f4ff" opacity={0.35 + (i % 4) * 0.12} />
        ))}
        {/* aurora */}
        <g filter="url(#ps-blur)" className="polar-aurora">
          <path d="M-50 150 C 200 60, 420 210, 650 120 S 1000 60, 1260 140 L 1260 190 C 1000 110, 820 230, 640 170 S 220 120, -50 210 Z" fill="url(#ps-aurora)" />
          <path d="M-50 90 C 260 40, 520 130, 760 70 S 1100 40, 1260 80 L 1260 110 C 1060 80, 860 140, 700 110 S 240 80, -50 130 Z" fill="url(#ps-aurora)" opacity="0.6" />
        </g>
        {/* far ice ridges */}
        <path d="M0 330 L 90 286 L 150 304 L 240 258 L 330 300 L 420 276 L 520 312 L 600 290 L 700 318 L 790 270 L 880 300 L 980 262 L 1080 300 L 1200 280 L 1200 360 L 0 360 Z" fill="#a9cbe6" opacity="0.55" />
        <path d="M0 350 L 120 318 L 210 336 L 330 306 L 450 340 L 560 322 L 690 348 L 820 316 L 940 342 L 1060 318 L 1200 336 L 1200 372 L 0 372 Z" fill="#cfe4f4" opacity="0.8" />
        {/* water */}
        <rect y="366" width="1200" height="154" fill="url(#ps-sea)" />
        <g stroke="#8fc1e8" strokeOpacity="0.25" strokeWidth="2" strokeLinecap="round">
          <path d="M80 410 h60 M260 440 h90 M520 420 h50 M760 452 h80 M980 418 h70 M1100 470 h50 M150 488 h70 M420 492 h60" />
        </g>
        {/* floes */}
        <Floe x={70} y={430} w={180} />
        <Floe x={900} y={455} w={220} />
        <Floe x={1080} y={400} w={110} />
        <Floe x={330} y={478} w={120} />
        {/* the bear's floe and the bear */}
        <Floe x={520} y={402} w={300} />
        <g transform="translate(578 300) scale(1.05)">
          <Bear />
        </g>
        {/* the bear's reflection, faint */}
        <g transform="translate(578 520) scale(1.05 -0.35)" opacity="0.12">
          <Bear />
        </g>
      </svg>
      <Snow />
    </div>
  );
}

const STARS: [number, number, number][] = [
  [60, 40, 1.4], [140, 90, 1], [230, 30, 1.6], [330, 70, 1], [410, 24, 1.2], [520, 52, 1], [610, 20, 1.5], [700, 60, 1],
  [790, 28, 1.3], [880, 84, 1], [960, 36, 1.6], [1050, 66, 1], [1130, 26, 1.2], [1170, 96, 1], [470, 110, 1], [860, 130, 1],
  [180, 150, 1], [1010, 150, 1.1], [300, 200, 0.9], [740, 190, 0.9],
];

function Floe({ x, y, w }: { x: number; y: number; w: number }) {
  const h = w * 0.16;
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d={`M0 ${h * 0.4} L ${w * 0.08} 0 L ${w * 0.9} ${h * 0.1} L ${w} ${h * 0.5} L ${w * 0.94} ${h} L ${w * 0.06} ${h * 0.95} Z`} fill="#9cc6e6" />
      <path d={`M0 ${h * 0.4} L ${w * 0.08} 0 L ${w * 0.9} ${h * 0.1} L ${w} ${h * 0.5} L ${w * 0.5} ${h * 0.62} Z`} fill="url(#ps-ice)" />
    </g>
  );
}

/** A polar bear, side on, facing right. About 200 x 110 units. */
function Bear() {
  return (
    <g>
      {/* far legs, in shadow */}
      <path d="M150 84 L 152 104 C 152 107 150 108 147 108 L 139 108 C 136 108 135 106 136 103 L 137 86 Z" fill="#c3d7e7" />
      <path d="M58 82 L 56 103 C 56 106 54 108 51 108 L 43 108 C 40 108 39 106 40 103 L 44 84 Z" fill="#c3d7e7" />
      {/* body */}
      <path
        d="M22 70 C 20 48 44 34 80 33 C 108 32 128 36 142 44 C 150 40 160 38 170 41 C 180 44 188 50 194 56 C 198 60 199 65 195 67 C 190 69 182 69 176 70 C 170 72 166 76 164 81 L 163 102 C 163 106 160 108 156 108 L 147 108 C 144 108 143 105 144 102 L 145 87 C 124 90 92 90 66 86 L 64 102 C 64 106 61 108 57 108 L 45 108 C 41 108 39 105 40 101 L 41 87 C 30 84 23 78 22 70 Z"
        fill="#f4f9fd"
      />
      {/* soft shading under the belly and along the back leg */}
      <path d="M44 84 C 70 90 120 91 146 86 L 145 90 C 120 94 72 94 44 89 Z" fill="#d7e6f2" />
      <path d="M22 70 C 24 79 31 85 41 87 L 41 80 C 32 78 26 75 22 70 Z" fill="#dde9f4" />
      {/* ear, eye, nose, mouth */}
      <circle cx="165" cy="42" r="4.5" fill="#e6f0f8" stroke="#c3d7e7" strokeWidth="1" />
      <circle cx="182" cy="51" r="1.9" fill="#13263b" />
      <ellipse cx="196" cy="62.5" rx="3.2" ry="2.5" fill="#13263b" />
      <path d="M189 67 C 186 68.5 183 68.5 181 67.5" stroke="#9fb6c9" strokeWidth="1.2" fill="none" strokeLinecap="round" />
      {/* paws */}
      <path d="M147 108 h 9 M45 108 h 12" stroke="#c3d7e7" strokeWidth="1.5" strokeLinecap="round" />
    </g>
  );
}

/** Light snowfall. Stops when the person prefers less motion. */
function Snow() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let w = 0;
    let h = 0;
    const flakes = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random(), r: 0.6 + Math.random() * 1.8, s: 0.15 + Math.random() * 0.35, d: Math.random() * Math.PI * 2 }));
    const resize = () => {
      const dpr = Math.min(2, devicePixelRatio || 1);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const obs = new ResizeObserver(resize);
    obs.observe(canvas);
    let raf = 0;
    const frame = (ms: number) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(240, 248, 255, 0.85)';
      for (const f of flakes) {
        f.y += (f.s * f.r) / h;
        f.x += Math.sin(ms / 2400 + f.d) * 0.00025;
        if (f.y > 1.02) {
          f.y = -0.02;
          f.x = Math.random();
        }
        ctx.beginPath();
        ctx.arc(f.x * w, f.y * h, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      obs.disconnect();
    };
  }, []);
  return <canvas ref={ref} className="pointer-events-none absolute inset-0 h-full w-full" />;
}
