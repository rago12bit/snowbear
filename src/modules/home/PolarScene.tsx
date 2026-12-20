import { useCallback, useEffect, useRef, useState } from 'react';
import { cx } from '../../lib/ui';
import { ArcticFox, Igloo, SittingBear, SleepingBear, Snowman, WalkingBear } from './Bears';

/** A bear that reacts when a pointer comes over it or it's tapped, for `ms`. */
function usePoke(ms: number) {
  const [on, setOn] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const poke = useCallback(() => {
    setOn(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOn(false), ms);
  }, [ms]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [on, { onPointerEnter: poke, onClick: poke }] as const;
}

/**
 * The home screen's ground: icebergs on the horizon, snow drifts, an igloo and
 * a family of polar bears. Anchored to the bottom and centred, so the bears
 * stay in view on a phone.
 */
export function PolarScene({ className, friends = false }: { className?: string; friends?: boolean }) {
  const [floe, pokeFloe] = usePoke(1600);
  const [mother, pokeMother] = usePoke(1500);
  const [cub, pokeCub] = usePoke(1000);
  const [friend, pokeFriend] = usePoke(1900);
  const [sleeper, pokeSleeper] = usePoke(2600);
  const [fox, pokeFox] = usePoke(1000);
  const [snowman, pokeSnowman] = usePoke(1200);
  return (
    <svg className={className} viewBox="0 0 1440 360" preserveAspectRatio="xMidYMax slice" aria-hidden>
      <defs>
        <linearGradient id="ps-berg" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#d6e8f7" />
        </linearGradient>
        <linearGradient id="ps-snow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#eaf3fb" />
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
      {/* a far bear on a floe; it bobs when you reach it */}
      <g className={cx('bear-poke bear-bob', floe && 'on')} {...pokeFloe}>
        <path d="M232 196 L 246 186 L 330 186 L 344 196 Z" fill="#ffffff" stroke="#b6d1ea" strokeWidth="1.2" />
        <g transform="translate(300 186) scale(-0.32 0.32) translate(-100 -110)">
          <WalkingBear />
        </g>
      </g>

      {/* rolling snow drifts: a far bank, a cool shadow, then the near bank */}
      <path d="M0 212 C 140 194, 260 196, 380 205 S 620 220, 760 204 S 1000 188, 1140 199 S 1360 212, 1440 201 V360 H0 Z" fill="#e8f3fc" />
      <path d="M0 212 C 140 194, 260 196, 380 205 S 620 220, 760 204 S 1000 188, 1140 199 S 1360 212, 1440 201" fill="none" stroke="#ffffff" strokeWidth="2.5" />
      <path d="M0 256 C 180 238, 340 242, 500 252 S 800 266, 980 249 S 1260 236, 1440 250 V360 H0 Z" fill="#d4e7f6" />
      <path d="M0 262 C 180 244, 340 248, 500 258 S 800 272, 980 255 S 1260 242, 1440 256 V360 H0 Z" fill="url(#ps-snow)" />
      {/* a few wind ripples on the near bank */}
      <g stroke="#dcebf8" strokeWidth="2" strokeLinecap="round" fill="none">
        <path d="M80 300 q 30 -6 60 0 M300 318 q 40 -7 80 0 M960 314 q 34 -6 68 0 M1180 330 q 40 -7 80 0" />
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
      {/* On the front page: a snowman and an arctic fox join them on the left. */}
      {friends && (
        <>
          <ellipse cx="358" cy="330" rx="40" ry="6" fill="#cfe1f1" />
          <g transform="translate(313 202)">
            <g className={cx('bear-poke bear-hop', snowman && 'on')} {...pokeSnowman}>
              <Snowman />
            </g>
          </g>
          <ellipse cx="992" cy="340" rx="36" ry="5" fill="#cfe1f1" />
          <g transform="translate(950 274) scale(0.76)">
            <g className={cx('bear-poke bear-hop', fox && 'on')} {...pokeFox}>
              <ArcticFox />
            </g>
          </g>
        </>
      )}
      {/* asleep until you come near: it lifts its head and looks, then dozes off again */}
      <g className={cx('bear-poke bear-sleep', sleeper && 'awake')} {...pokeSleeper}>
        <g transform="translate(1020 222)">
          <SleepingBear awake={sleeper} />
        </g>
        <g className="bear-z" fill="#5d8fc7" fontFamily="var(--font-sans)" fontWeight="700">
          <text x="1022" y="214" fontSize="18">z</text>
          <text x="1008" y="196" fontSize="14">z</text>
          <text x="998" y="182" fontSize="11">z</text>
        </g>
      </g>

      {/* mother walking, cub behind, a friend sitting up and waving */}
      <g transform="translate(422 262) scale(0.6)">
        <g className={cx('bear-poke bear-hop', cub && 'on')} {...pokeCub}>
          <WalkingBear />
        </g>
      </g>
      {/* the mother rears up and huffs a cloud of cold breath */}
      <g transform="translate(540 196) scale(1.22)">
        <g className={cx('bear-poke bear-rear', mother && 'on')} {...pokeMother}>
          <WalkingBear />
          <g className="bear-puff" fill="#ffffff" stroke="#c9ddf0" strokeWidth="1.2">
            <circle cx="210" cy="58" r="5" />
            <circle cx="222" cy="51" r="7" />
            <circle cx="237" cy="45" r="9" />
          </g>
        </g>
      </g>
      <g transform="translate(818 196)">
        <g className={cx('bear-poke bear-friend', friend && 'on')} {...pokeFriend}>
          <SittingBear wave />
        </g>
      </g>
    </svg>
  );
}
