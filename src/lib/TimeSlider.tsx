import { useEffect, useRef } from 'react';
import { Pause, Play } from 'lucide-react';
import { cx } from './ui';
import { useLang, type Lang } from './i18n';

export const HOURS = 24;

/** The clock time `offset` hours from `start`, in IST: "Sat 5:40 AM" or "शनि सुबह 5:40". Whole hours drop the ":00". */
export function slotLabel(start: number, offset: number, lang: Lang = 'en') {
  const now = Math.abs(offset) < 5 / 60;
  if (now) return lang === 'hi' ? 'अभी' : 'Now';
  // Round to ten minutes; finer than that reads as noise while playing.
  const ms = Math.round((start + offset * 3_600_000) / 600_000) * 600_000;
  const ist = new Date(ms + 5.5 * 3_600_000);
  const h = ist.getUTCHours();
  const m = ist.getUTCMinutes();
  const clock = `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
  if (lang === 'hi') {
    const day = ['रवि', 'सोम', 'मंगल', 'बुध', 'गुरु', 'शुक्र', 'शनि'][ist.getUTCDay()];
    const part = h < 4 ? 'रात' : h < 12 ? 'सुबह' : h < 17 ? 'दोपहर' : h < 20 ? 'शाम' : 'रात';
    return `${day} ${part} ${clock}${m ? '' : ' बजे'}`;
  }
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][ist.getUTCDay()];
  return `${day} ${clock} ${h < 12 ? 'AM' : 'PM'}`;
}

export interface TrackMark {
  at: number;
  color: string;
  label: string;
}

/**
 * Scrub through time, hours from now. Play glides continuously and stops at
 * the end; playing from the end starts again from the beginning. With a
 * negative `min` it reaches into the past too.
 */
export function TimeSlider({
  start,
  value,
  onChange,
  playing,
  setPlaying,
  min = 0,
  max = HOURS,
  marks = [],
  profile,
}: {
  start: number;
  value: number;
  onChange: (h: number) => void;
  playing: boolean;
  setPlaying: (p: boolean) => void;
  min?: number;
  max?: number;
  /** Hours worth flagging on the track, e.g. when fog is thickest. */
  marks?: TrackMark[];
  /** A small bar chart over the track: one bar per hour, height 0..1. */
  profile?: { at: number; value: number; color: string }[];
}) {
  const { lang, t } = useLang();
  const v = useRef(value);
  v.current = value;
  const span = max - min;
  const pct = (h: number) => `${((h - min) / span) * 100}%`;

  useEffect(() => {
    if (!playing) return;
    // The whole span in about fourteen seconds, whatever its length.
    const rate = span / 14_000;
    let last = performance.now();
    let raf = 0;
    if (v.current >= max - 0.01) onChange(min);
    const step = (now: number) => {
      const next = Math.min(max, v.current + (now - last) * rate);
      last = now;
      onChange(next);
      if (next >= max) setPlaying(false);
      else raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, min, max]);

  const whole = Math.round(value);
  const readout =
    Math.abs(value) < 5 / 60
      ? min < 0
        ? t('Drag to look back or ahead', 'पीछे या आगे देखने के लिए खिसकाएँ')
        : t('Drag to look ahead', 'आगे देखने के लिए खिसकाएँ')
      : whole > 0
        ? t(`+${whole} h`, `+${whole} घंटे`)
        : whole < 0
          ? t(`${-whole} h ago`, `${-whole} घंटे पहले`)
          : '';

  return (
    <div className="flex items-center gap-3 rounded-2xl border border-line bg-card/95 px-3 py-2.5 shadow-[0_6px_20px_rgb(31_42_55/0.12)] backdrop-blur">
      <button
        onClick={() => setPlaying(!playing)}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink text-paper"
        aria-label={playing ? t('Pause', 'रोकें') : t('Play through time', 'समय के साथ चलाएँ')}
      >
        {playing ? <Pause size={18} /> : <Play size={18} className="ml-0.5" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2 text-sm">
          <span className="board text-[20px]">{slotLabel(start, value, lang)}</span>
          <span className="truncate text-xs text-muted tabular-nums">{readout}</span>
        </div>
        <div className={cx('relative', profile ? 'mt-1' : 'mt-1.5')}>
          {profile && (
            <div className="pointer-events-none mx-[9px] flex h-5 items-end gap-px" aria-hidden>
              {profile.map((b) => (
                <span
                  key={b.at}
                  className="flex-1 rounded-t-[2px]"
                  style={{ height: `${Math.max(8, b.value * 100)}%`, background: b.color, opacity: b.at <= value ? 0.9 : 0.4 }}
                />
              ))}
            </div>
          )}
          <div className="relative">
            {/* marks and the "now" tick sit under the track */}
            <div className="pointer-events-none absolute inset-x-[9px] top-1/2 h-1.5 -translate-y-1/2">
              {min < 0 && <span className="absolute -top-1.5 h-4 w-0.5 -translate-x-1/2 rounded-full bg-ink/60" style={{ left: pct(0) }} />}
              {marks.map((m) => (
                <span
                  key={`${m.at}-${m.label}`}
                  title={m.label}
                  className="absolute top-0 h-1.5 w-1.5 -translate-x-1/2 rounded-full"
                  style={{ left: pct(m.at), background: m.color }}
                />
              ))}
            </div>
            <input
              type="range"
              min={min}
              max={max}
              step="any"
              value={value}
              aria-label={t('Hours from now', 'अभी से घंटे')}
              aria-valuetext={slotLabel(start, value, lang)}
              onChange={(e) => {
                setPlaying(false);
                onChange(Number(e.target.value));
              }}
              onKeyDown={(e) => {
                const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
                if (!d) return;
                e.preventDefault();
                setPlaying(false);
                onChange(Math.max(min, Math.min(max, Math.round(value) + d)));
              }}
              className="time-range relative w-full"
            />
          </div>
          {min < 0 && (
            <div className="relative mx-[9px] h-3 text-[10px] text-muted" aria-hidden>
              <span className="absolute left-0">{t(`${-min} h ago`, `${-min} घंटे पहले`)}</span>
              <span className="absolute -translate-x-1/2" style={{ left: pct(0) }}>
                {t('Now', 'अभी')}
              </span>
              <span className="absolute right-0">+{max} {t('h', 'घंटे')}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
