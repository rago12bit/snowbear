import { useEffect, useRef } from 'react';
import { Pause, Play } from 'lucide-react';
import { cx } from './ui';

export const HOURS = 24;

/** The clock time `offset` hours from `start`, in IST, e.g. "Sat 6 AM". */
export function slotLabel(start: number, offset: number) {
  if (offset === 0) return 'Now';
  return new Date(start + offset * 3_600_000)
    .toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', hour12: true, timeZone: 'Asia/Kolkata' })
    .replace(',', '')
    .toUpperCase()
    .replace(/^(\w)(\w+)/, (_, a: string, b: string) => a + b.toLowerCase());
}

/**
 * Scrub the next 24 hours. Play steps an hour at a time and stops at the end;
 * playing from the end starts again from now.
 */
export function TimeSlider({
  start,
  value,
  onChange,
  playing,
  setPlaying,
  marks = [],
}: {
  start: number;
  value: number;
  onChange: (h: number) => void;
  playing: boolean;
  setPlaying: (p: boolean) => void;
  /** Hours worth flagging on the track, e.g. when fog is thickest. */
  marks?: { at: number; color: string; label: string }[];
}) {
  const v = useRef(value);
  v.current = value;

  useEffect(() => {
    if (!playing) return;
    if (v.current >= HOURS) onChange(0);
    const t = setInterval(() => {
      if (v.current >= HOURS) {
        setPlaying(false);
        return;
      }
      onChange(v.current + 1);
    }, 650);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  return (
    <div className="flex items-center gap-3 rounded-2xl border border-line bg-card/95 px-3 py-2.5 shadow-[0_6px_20px_rgb(31_42_55/0.12)] backdrop-blur">
      <button
        onClick={() => setPlaying(!playing)}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink text-paper"
        aria-label={playing ? 'Pause' : 'Play the next 24 hours'}
      >
        {playing ? <Pause size={18} /> : <Play size={18} className="ml-0.5" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between text-sm">
          <span className="board text-[20px]">{slotLabel(start, value)}</span>
          <span className="text-xs text-muted">{value === 0 ? 'Drag to look ahead' : `+${value} h`}</span>
        </div>
        <div className="relative mt-1.5">
          {/* marks sit under the track */}
          <div className="pointer-events-none absolute inset-x-[9px] top-1/2 h-1.5 -translate-y-1/2">
            {marks.map((m) => (
              <span
                key={`${m.at}-${m.label}`}
                title={m.label}
                className="absolute top-0 h-1.5 w-1.5 -translate-x-1/2 rounded-full"
                style={{ left: `${(m.at / HOURS) * 100}%`, background: m.color }}
              />
            ))}
          </div>
          <input
            type="range"
            min={0}
            max={HOURS}
            step={1}
            value={value}
            aria-label="Hours from now"
            aria-valuetext={slotLabel(start, value)}
            onChange={(e) => {
              setPlaying(false);
              onChange(Number(e.target.value));
            }}
            className={cx('time-range relative w-full')}
          />
        </div>
      </div>
    </div>
  );
}
