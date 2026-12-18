import { Igloo, SittingBear, SleepingBear, WalkingBear } from './Bears';

/**
 * The home screen's ground: icebergs on the horizon, snow drifts, an igloo and
 * a family of polar bears. Anchored to the bottom and centred, so the bears
 * stay in view on a phone.
 */
export function PolarScene({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 1440 360" preserveAspectRatio="xMidYMax slice" aria-hidden>
      <defs>
        <linearGradient id="ps-berg" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#d6e8f7" />
        </linearGradient>
        <linearGradient id="ps-sea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8fc3ec" />
          <stop offset="1" stopColor="#b5d9f4" />
        </linearGradient>
      </defs>

      {/* icebergs on the horizon */}
      <g opacity="0.95">
        <path d="M40 182 L 96 112 L 128 128 L 170 84 L 232 182 Z" fill="url(#ps-berg)" stroke="#b6d1ea" strokeWidth="1.5" />
        <path d="M170 84 L 232 182 L 186 182 L 160 120 Z" fill="#cfe3f5" />
        <path d="M1110 182 L 1160 118 L 1196 140 L 1250 70 L 1300 126 L 1336 104 L 1400 182 Z" fill="url(#ps-berg)" stroke="#b6d1ea" strokeWidth="1.5" />
        <path d="M1250 70 L 1300 126 L 1336 104 L 1400 182 L 1290 182 L 1268 120 Z" fill="#cfe3f5" />
        <path d="M640 182 L 676 150 L 702 160 L 732 136 L 776 182 Z" fill="url(#ps-berg)" stroke="#b6d1ea" strokeWidth="1.2" opacity="0.8" />
      </g>
      {/* a strip of open water */}
      <rect x="0" y="180" width="1440" height="26" fill="url(#ps-sea)" />
      <path d="M90 192 h40 M300 198 h60 M520 190 h30 M860 196 h50 M1060 191 h40 M1300 198 h50" stroke="#ffffff" strokeOpacity="0.6" strokeWidth="2" strokeLinecap="round" />
      {/* a far bear on a floe */}
      <path d="M232 196 L 246 186 L 330 186 L 344 196 Z" fill="#ffffff" stroke="#b6d1ea" strokeWidth="1.2" />
      <g transform="translate(300 186) scale(-0.32 0.32) translate(-100 -110)">
        <WalkingBear />
      </g>

      {/* snow drifts, pixel-stepped like the page edge */}
      <g shapeRendering="crispEdges">
        <path d="M0 214 H90 V206 H200 V200 H330 V206 H460 V212 H600 V204 H720 V198 H860 V204 H980 V210 H1100 V202 H1240 V196 H1360 V204 H1440 V360 H0 Z" fill="#eaf4fc" />
        <path d="M0 262 H120 V254 H260 V248 H400 V254 H560 V262 H700 V256 H840 V250 H1000 V256 H1140 V264 H1300 V258 H1440 V360 H0 Z" fill="#ffffff" />
        <path d="M0 352 H1440 V360 H0 Z" fill="#dcebf8" />
      </g>

      {/* soft shadows under everyone */}
      <g fill="#cfe1f1">
        <ellipse cx="660" cy="331" rx="128" ry="9" />
        <ellipse cx="478" cy="326" rx="64" ry="6" />
        <ellipse cx="880" cy="326" rx="64" ry="7" />
        <ellipse cx="1120" cy="300" rx="100" ry="7" />
        <ellipse cx="1300" cy="300" rx="84" ry="6" />
      </g>

      <g transform="translate(1220 210)">
        <Igloo />
      </g>
      <g transform="translate(1020 222)">
        <SleepingBear />
      </g>
      <g className="bear-z" fill="#5d8fc7" fontFamily="var(--font-sans)" fontWeight="700">
        <text x="1022" y="214" fontSize="18">z</text>
        <text x="1008" y="196" fontSize="14">z</text>
        <text x="998" y="182" fontSize="11">z</text>
      </g>

      {/* mother walking, cub behind, a friend sitting up and waving */}
      <g transform="translate(422 262) scale(0.6)">
        <WalkingBear />
      </g>
      <g transform="translate(540 196) scale(1.22)">
        <WalkingBear />
      </g>
      <g transform="translate(818 196)">
        <SittingBear wave />
      </g>
    </svg>
  );
}
