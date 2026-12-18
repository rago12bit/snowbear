import { startTransition, useId, useMemo, useRef, useState } from 'react';
import { aqiFromPm25, categorise } from '../../../shared/air';
import { valueAtSmooth, type HourValue } from '../../../shared/forecast';
import { BAND_HI, useLang } from '../../lib/i18n';
import { useScrub } from '../../lib/scrub';
import { BAND_COLOR } from './bands';

const H = 3_600_000;

/**
 * PM2.5 over a day back and a day ahead, as a filled line in the band colours.
 * Tap, drag or use the arrow keys to read any hour; the choice is shared with
 * the rest of the page through `at`. The chart follows the finger at once and
 * the rest of the page catches up in the background.
 */
export function AirChart({
  series,
  now,
  at,
  onAt,
  nowPm,
  fromH = -24,
  toH = 24,
}: {
  series: HourValue[];
  now: number;
  /** The reading now, as the card shows it, so the two never disagree. */
  nowPm?: number | null;
  at: number;
  onAt: (ms: number) => void;
  fromH?: number;
  toH?: number;
}) {
  const { lang, t } = useLang();
  const id = useId();
  const box = useRef<SVGSVGElement>(null);
  const [live, setLive] = useState<number | null>(null);
  const W = 600;
  const HT = 120;
  const start = now + fromH * H;
  const end = now + toH * H;

  const pts = useMemo(() => {
    const out: { ms: number; v: number }[] = [];
    for (let ms = start; ms <= end; ms += H / 2) {
      const v = valueAtSmooth(series, ms);
      if (v !== undefined) out.push({ ms, v });
    }
    return out;
  }, [series, start, end]);

  const max = Math.max(...pts.map((p) => p.v), 60) * 1.12;
  const x = (ms: number) => ((ms - start) / (end - start)) * W;
  const y = (v: number) => HT - (v / max) * HT;
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.ms).toFixed(1)} ${y(p.v).toFixed(1)}`).join(' ');
  const area = pts.length ? `${line} L ${x(pts[pts.length - 1].ms)} ${HT} L ${x(pts[0].ms)} ${HT} Z` : '';
  // The area takes each band's colour where the line sits in it.
  const stops = pts.map((p) => ({ off: (x(p.ms) / W) * 100, color: BAND_COLOR[categorise(p.v)] }));

  const timeAt = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return Math.round((start + f * (end - start)) / (H / 4)) * (H / 4);
  };
  const latest = useRef(at);
  const scrub = useScrub({
    onPick: (clientX) => {
      const ms = timeAt(clientX);
      latest.current = ms;
      setLive(ms);
      startTransition(() => onAt(ms));
    },
    onEnd: () => {
      onAt(latest.current);
      setLive(null);
    },
  });

  if (pts.length < 2) return null;
  const sel = Math.min(end, Math.max(start, live ?? at));
  const isNow = Math.abs(sel - now) < 10 * 60_000;
  const v = isNow && nowPm != null ? nowPm : valueAtSmooth(series, sel);
  const aqi = v === undefined ? null : aqiFromPm25(v);
  const cat = v === undefined ? null : categorise(v);
  const label = new Date(sel).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const frac = (sel - start) / (end - start);

  const ticks = [fromH, fromH / 2, 0, toH / 2, toH].map((h) => now + h * H);

  return (
    <div className="mt-4 select-none">
      {/* the reading at the chosen hour */}
      <div className="relative h-11">
        <div
          className="absolute top-0 rounded-lg border border-line bg-card px-2.5 py-1 text-left leading-tight shadow-sm"
          style={{ left: `${frac * 100}%`, transform: `translateX(-${frac * 100}%)` }}
        >
          <span className="block whitespace-nowrap text-xs text-muted">{isNow ? t('Now', 'अभी') : label}</span>
          <span className="block whitespace-nowrap text-sm font-semibold tabular-nums" style={{ color: cat ? BAND_COLOR[cat] : undefined }}>
            {aqi === null
              ? t('No data', 'डेटा नहीं')
              : `${t('AQI', 'AQI')} ${aqi}, ${cat ? (lang === 'hi' ? BAND_HI[cat] : cat.toLowerCase()) : ''}`}
            <span className="ml-1.5 font-normal text-muted">PM2.5 {Math.round(v ?? 0)}</span>
          </span>
        </div>
      </div>
      <svg
        ref={box}
        viewBox={`0 0 ${W} ${HT}`}
        preserveAspectRatio="none"
        className="mt-1 h-28 w-full cursor-crosshair touch-pan-y overflow-visible rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ink/40"
        role="slider"
        tabIndex={0}
        aria-label={t('Air quality by hour. Use the arrow keys to move through time.', 'घंटे के हिसाब से हवा। समय बदलने के लिए तीर कुंजियाँ दबाएँ।')}
        aria-valuemin={fromH}
        aria-valuemax={toH}
        aria-valuenow={Math.round((sel - now) / H)}
        aria-valuetext={aqi === null ? label : `${label}: AQI ${aqi}`}
        {...scrub}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowRight' ? H : e.key === 'ArrowLeft' ? -H : 0;
          if (!d) return;
          e.preventDefault();
          onAt(Math.min(end, Math.max(start, sel + d)));
        }}
      >
        <defs>
          <linearGradient id={`${id}-fill`} x1="0" x2="1" y1="0" y2="0">
            {stops.map((s, i) => (
              <stop key={i} offset={`${s.off}%`} stopColor={s.color} />
            ))}
          </linearGradient>
        </defs>
        {/* band guides at 60 (satisfactory) and 120 (poor) */}
        {[60, 120, 250].filter((g) => g < max).map((g) => (
          <line key={g} x1="0" x2={W} y1={y(g)} y2={y(g)} stroke="rgb(15 33 64 / 0.12)" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
        ))}
        <path d={area} fill={`url(#${id}-fill)`} opacity="0.35" />
        <path d={line} fill="none" stroke={`url(#${id}-fill)`} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        {/* now */}
        <line x1={x(now)} x2={x(now)} y1="0" y2={HT} stroke="rgb(15 33 64 / 0.45)" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
        {/* the chosen hour */}
        <line x1={x(sel)} x2={x(sel)} y1="0" y2={HT} stroke="#0f2140" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      {/* the dot sits outside the stretched SVG so it stays round */}
      <div className="relative -mt-28 h-28 pointer-events-none">
        {v !== undefined && (
          <span
            className="absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card shadow"
            style={{ left: `${frac * 100}%`, top: `${(y(v) / HT) * 100}%`, background: cat ? BAND_COLOR[cat] : '#0f2140' }}
          />
        )}
      </div>
      <div className="relative mt-1 h-4 text-xs text-muted tabular-nums">
        {ticks.map((ms, i) => (
          <span key={ms} className="absolute -translate-x-1/2 whitespace-nowrap first:translate-x-0 last:-translate-x-full" style={{ left: `${(i / (ticks.length - 1)) * 100}%` }}>
            {ms === now ? t('Now', 'अभी') : new Date(ms).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'short', hour: 'numeric' })}
          </span>
        ))}
      </div>
    </div>
  );
}
