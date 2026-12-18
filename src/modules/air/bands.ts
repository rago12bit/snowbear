import { categorise, type Category, type GroundAssessment } from '../../../shared/air';
import type { AirForecast } from '../../../shared/forecast';
import type { Tone } from '../../lib/ui';

/** India's air-quality bands, in the order and hues people already know, toned for paper. */
export const BAND_COLOR: Record<Category | 'unknown', string> = {
  Good: '#2f8a5f',
  Satisfactory: '#7cb342',
  Moderate: '#d9a400',
  Poor: '#ef8a24',
  'Very poor': '#d93a2b',
  Severe: '#8e1b1b',
  unknown: '#8a9bb0',
};

export const bandTone = (c: Category | 'unknown'): Tone =>
  c === 'Good' || c === 'Satisfactory' ? 'safe' : c === 'Moderate' || c === 'Poor' ? 'tight' : c === 'unknown' ? 'neutral' : 'missed';

export const istClock = (iso: string) =>
  new Date(iso)
    .toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })
    .replace(':00', '')
    .toUpperCase();

const istDay = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3_600_000).getUTCDate();

export function windowLabel(start: string, end: string) {
  const day = istDay(start) === istDay(new Date().toISOString()) ? 'today' : 'tomorrow';
  return `${istClock(start)} to ${istClock(end)} ${day}`;
}

/** What a cricket captain wants to know: go now, wait, or skip. */
export function airVerdict(a: GroundAssessment, f: AirForecast | null): { tone: Tone; title: string; sub: string } {
  const w = f?.windows[0];
  if (a.pm25 === null) {
    return { tone: 'neutral', title: 'No reading yet', sub: 'Refresh to fetch the forecast and nearby stations.' };
  }
  const good = a.category === 'Good' || a.category === 'Satisfactory';
  if (good) return { tone: 'safe', title: 'Play now', sub: `PM2.5 about ${a.pm25}, ${a.category.toLowerCase()}` };
  if (w && w.pm25 < a.pm25 * 0.8) {
    const wCat = categorise(w.pm25);
    const harsh = wCat === 'Very poor' || wCat === 'Severe';
    return {
      tone: harsh ? 'missed' : bandTone(wCat),
      title: harsh ? 'Keep practice indoors' : `Wait till ${istClock(w.start)}`,
      sub: harsh
        ? `Even the cleanest window (${windowLabel(w.start, w.end)}) stays ${wCat.toLowerCase()}`
        : `Cleanest ${windowLabel(w.start, w.end)}, about ${w.pm25} against ${a.pm25} now`,
    };
  }
  if (a.category === 'Very poor' || a.category === 'Severe') {
    return { tone: 'missed', title: 'Keep practice indoors', sub: `PM2.5 about ${a.pm25} and not clearing soon` };
  }
  return { tone: 'tight', title: 'Short session only', sub: `PM2.5 about ${a.pm25}, ${a.category.toLowerCase()}, and no cleaner window ahead` };
}
