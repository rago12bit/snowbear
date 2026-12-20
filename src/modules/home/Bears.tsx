// Our own polar bears, drawn for Snowbear. White fur with a cold blue edge so
// they read against snow.

const FUR = '#ffffff';
const SHADE = '#e3eef8';
const EDGE = '#8fb2d4';
const INK = '#0f2140';

/** The app's mark: a bear's face, front on. */
export function BearMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <circle cx="12.5" cy="13" r="6.5" fill={FUR} stroke="#2a6fd3" strokeWidth="2.2" />
      <circle cx="35.5" cy="13" r="6.5" fill={FUR} stroke="#2a6fd3" strokeWidth="2.2" />
      <circle cx="12.5" cy="13" r="2.8" fill="#cfe3f6" />
      <circle cx="35.5" cy="13" r="2.8" fill="#cfe3f6" />
      <ellipse cx="24" cy="27" rx="16.5" ry="15.5" fill={FUR} stroke="#2a6fd3" strokeWidth="2.2" />
      <circle cx="17.5" cy="24" r="2" fill={INK} />
      <circle cx="30.5" cy="24" r="2" fill={INK} />
      <ellipse cx="24" cy="32" rx="7" ry="5.4" fill="#eaf3fb" stroke="#b7d0e8" strokeWidth="1.2" />
      <ellipse cx="24" cy="29.8" rx="2.9" ry="2.1" fill={INK} />
      <path d="M24 31.6 v2.2 M21.2 34.6 q2.8 1.8 5.6 0" stroke={INK} strokeWidth="1.3" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** Side on, walking right. About 200 x 110 units. */
export function WalkingBear() {
  return (
    <g strokeLinejoin="round">
      <path d="M150 84 L 152 104 C 152 107 150 108 147 108 L 139 108 C 136 108 135 106 136 103 L 137 86 Z" fill={SHADE} stroke={EDGE} strokeWidth="1.5" />
      <path d="M58 82 L 56 103 C 56 106 54 108 51 108 L 43 108 C 40 108 39 106 40 103 L 44 84 Z" fill={SHADE} stroke={EDGE} strokeWidth="1.5" />
      <path
        d="M22 70 C 20 48 44 34 80 33 C 108 32 128 36 142 44 C 150 40 160 38 170 41 C 180 44 188 50 194 56 C 198 60 199 65 195 67 C 190 69 182 69 176 70 C 170 72 166 76 164 81 L 163 102 C 163 106 160 108 156 108 L 147 108 C 144 108 143 105 144 102 L 145 87 C 124 90 92 90 66 86 L 64 102 C 64 106 61 108 57 108 L 45 108 C 41 108 39 105 40 101 L 41 87 C 30 84 23 78 22 70 Z"
        fill={FUR}
        stroke={EDGE}
        strokeWidth="1.8"
      />
      <path d="M46 84 C 70 90 120 91 145 86 L 145 90 C 120 94 72 94 46 89 Z" fill={SHADE} />
      <circle cx="165" cy="42" r="4.5" fill={SHADE} stroke={EDGE} strokeWidth="1.2" />
      <circle cx="182" cy="51" r="2" fill={INK} />
      <ellipse cx="196" cy="62.5" rx="3.2" ry="2.5" fill={INK} />
      <path d="M189 67 C 186 68.5 183 68.5 181 67.5" stroke={EDGE} strokeWidth="1.3" fill="none" strokeLinecap="round" />
    </g>
  );
}

/** Sitting up, facing you. About 120 x 130 units. */
export function SittingBear({ wave = false }: { wave?: boolean }) {
  return (
    <g strokeLinejoin="round">
      <path d="M28 122 C 14 100 20 66 60 62 C 100 66 106 100 92 122 Z" fill={FUR} stroke={EDGE} strokeWidth="1.8" />
      <ellipse cx="60" cy="98" rx="19" ry="21" fill={SHADE} />
      {wave ? (
        <path className="bear-arm" d="M82 80 C 92 70 98 58 100 48 C 101 43 108 43 108 49 C 107 62 99 78 88 90 Z" fill={FUR} stroke={EDGE} strokeWidth="1.6" />
      ) : (
        <ellipse cx="71" cy="106" rx="8" ry="14" fill={FUR} stroke={EDGE} strokeWidth="1.5" />
      )}
      <ellipse cx="49" cy="106" rx="8" ry="14" fill={FUR} stroke={EDGE} strokeWidth="1.5" />
      <ellipse cx="34" cy="121" rx="15" ry="7" fill={FUR} stroke={EDGE} strokeWidth="1.5" />
      <ellipse cx="86" cy="121" rx="15" ry="7" fill={FUR} stroke={EDGE} strokeWidth="1.5" />
      <path d="M28 120 h3 M33 118.5 h3 M38 120 h3 M80 120 h3 M85 118.5 h3 M90 120 h3" stroke={EDGE} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="41" cy="30" r="7.5" fill={FUR} stroke={EDGE} strokeWidth="1.6" />
      <circle cx="79" cy="30" r="7.5" fill={FUR} stroke={EDGE} strokeWidth="1.6" />
      <circle cx="41" cy="30" r="3.2" fill={SHADE} />
      <circle cx="79" cy="30" r="3.2" fill={SHADE} />
      <ellipse cx="60" cy="47" rx="24" ry="21" fill={FUR} stroke={EDGE} strokeWidth="1.8" />
      <circle cx="51" cy="44" r="2.3" fill={INK} />
      <circle cx="69" cy="44" r="2.3" fill={INK} />
      <ellipse cx="60" cy="55" rx="10" ry="7.5" fill={SHADE} />
      <ellipse cx="60" cy="51.5" rx="4" ry="3" fill={INK} />
      <path d="M60 54.5 v2.5 M56.5 58.5 q3.5 2.2 7 0" stroke={INK} strokeWidth="1.4" fill="none" strokeLinecap="round" />
    </g>
  );
}

/** Curled up asleep, head on paws, facing left; `awake` lifts its head and opens its eye. About 190 x 80 units. */
export function SleepingBear({ awake = false }: { awake?: boolean }) {
  return (
    <g strokeLinejoin="round">
      <path d="M30 76 C 26 44 64 24 112 26 C 158 28 188 48 186 76 Z" fill={FUR} stroke={EDGE} strokeWidth="1.8" />
      <path d="M150 76 C 152 62 166 54 180 58 C 184 64 186 70 186 76 Z" fill={SHADE} stroke={EDGE} strokeWidth="1.4" />
      <path d="M70 70 C 100 64 140 64 168 70" stroke={SHADE} strokeWidth="6" fill="none" strokeLinecap="round" />
      <ellipse cx="38" cy="74" rx="24" ry="6.5" fill={FUR} stroke={EDGE} strokeWidth="1.5" />
      <g className="bear-head">
        <circle cx="48" cy="40" r="6.5" fill={FUR} stroke={EDGE} strokeWidth="1.5" />
        <path d="M8 62 C 6 50 20 40 40 42 C 58 44 66 54 62 66 C 58 72 40 72 22 70 C 14 69 9 66 8 62 Z" fill={FUR} stroke={EDGE} strokeWidth="1.8" />
        <ellipse cx="13" cy="61" rx="8" ry="6" fill={SHADE} />
        <ellipse cx="8.5" cy="59" rx="3.2" ry="2.5" fill={INK} />
        {awake ? <circle cx="32" cy="53" r="2.4" fill={INK} /> : <path d="M28 54 q4 3.5 8 0" stroke={INK} strokeWidth="1.6" fill="none" strokeLinecap="round" />}
      </g>
    </g>
  );
}

/** A snow-block dome with a dark doorway. About 160 x 90 units. */
export function Igloo() {
  return (
    <g strokeLinejoin="round">
      <path d="M4 88 C 4 36 40 6 80 6 C 120 6 156 36 156 88 Z" fill={FUR} stroke={EDGE} strokeWidth="1.8" />
      <path d="M80 6 C 120 6 156 36 156 88 L 120 88 C 124 50 108 20 80 6 Z" fill={SHADE} />
      <g stroke="#c4d9ec" strokeWidth="1.4" fill="none">
        <path d="M14 60 H146 M8 76 H152 M26 40 H134 M46 22 H114" />
        <path d="M40 60 V76 M80 60 V76 M118 60 V76 M60 40 V60 M100 40 V60 M60 76 V88 M134 76 V88 M30 76 V88 M80 22 V40" />
      </g>
      <path d="M56 88 V66 C 56 52 66 44 80 44 C 94 44 104 52 104 66 V88 Z" fill={FUR} stroke={EDGE} strokeWidth="1.6" />
      <path d="M64 88 V70 C 64 60 71 54 80 54 C 89 54 96 60 96 70 V88 Z" fill="#1c3f6e" />
    </g>
  );
}

/** A snowman with a blue scarf and twig arms. About 90 x 130 units, base at y 128. */
export function Snowman() {
  return (
    <g strokeLinejoin="round" strokeLinecap="round">
      <path d="M16 64 L 0 48 M6 54 l -6 2 M74 64 L 90 46 M84 52 l 6 3" stroke="#7a5a3c" strokeWidth="2.6" fill="none" />
      <ellipse cx="45" cy="104" rx="30" ry="25" fill={FUR} stroke={EDGE} strokeWidth="1.8" />
      <path d="M45 79 C 66 82 76 96 74 110 C 70 122 60 128 45 129 C 58 120 64 100 45 79 Z" fill={SHADE} />
      <ellipse cx="45" cy="64" rx="22" ry="19" fill={FUR} stroke={EDGE} strokeWidth="1.8" />
      <circle cx="45" cy="58" r="1.8" fill={INK} />
      <circle cx="45" cy="68" r="1.8" fill={INK} />
      <circle cx="45" cy="98" r="2" fill={INK} />
      <circle cx="45" cy="30" r="16" fill={FUR} stroke={EDGE} strokeWidth="1.8" />
      <circle cx="39" cy="27" r="2" fill={INK} />
      <circle cx="51" cy="27" r="2" fill={INK} />
      <path d="M45 32 L 60 35 L 45 36 Z" fill="#f08a3c" />
      <path d="M39 40 q6 3 12 0" stroke={INK} strokeWidth="1.3" fill="none" />
      <path d="M27 44 C 36 50 54 50 63 44 L 64 50 C 54 56 36 56 26 50 Z" fill="#2a6fd3" />
      <path d="M54 50 L 58 70 L 50 70 L 49 52 Z" fill="#2a6fd3" />
      <path d="M32 16 C 34 6 56 6 58 16 Z" fill="#1c3f6e" />
      <rect x="28" y="14" width="34" height="4" rx="2" fill="#1c3f6e" />
    </g>
  );
}

/** An arctic fox sitting, facing right, tail curled round its feet. About 110 x 90 units, base at y 88. */
export function ArcticFox() {
  return (
    <g strokeLinejoin="round">
      <path d="M30 86 C 2 88 -2 62 14 52 C 24 46 34 54 30 62 C 26 70 34 78 52 80 Z" fill={FUR} stroke={EDGE} strokeWidth="1.8" />
      <path d="M14 52 C 4 60 6 78 22 84 C 12 76 12 62 18 56 Z" fill={SHADE} />
      <path d="M34 86 C 26 64 36 40 58 38 C 76 38 84 58 80 86 Z" fill={FUR} stroke={EDGE} strokeWidth="1.8" />
      <path d="M60 50 C 70 58 72 74 68 86 L 80 86 C 84 66 78 52 60 50 Z" fill={SHADE} />
      <ellipse cx="64" cy="86" rx="9" ry="3.5" fill={FUR} stroke={EDGE} strokeWidth="1.4" />
      <path d="M56 26 L 58 8 L 68 22 Z" fill={FUR} stroke={EDGE} strokeWidth="1.6" />
      <path d="M70 24 L 78 8 L 82 26 Z" fill={FUR} stroke={EDGE} strokeWidth="1.6" />
      <path d="M59 22 L 60 13 L 65 21 Z M73 23 L 77 14 L 79 24 Z" fill={SHADE} />
      <path d="M52 34 C 52 22 64 18 76 22 C 86 26 98 32 106 36 C 108 38 106 41 102 42 C 92 44 80 46 70 48 C 60 48 52 42 52 34 Z" fill={FUR} stroke={EDGE} strokeWidth="1.8" />
      <circle cx="80" cy="31" r="2" fill={INK} />
      <ellipse cx="106" cy="37.5" rx="2.8" ry="2.2" fill={INK} />
    </g>
  );
}
