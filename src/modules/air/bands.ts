import { aqiFromPm25, categorise, type Category, type GroundAssessment } from '../../../shared/air';
import type { AirForecast } from '../../../shared/forecast';
import type { Tone } from '../../lib/ui';
import { BAND_HI, type T } from '../../lib/i18n';

const en: T = (e) => e;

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
    .toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })
    .replace(':00', '')
    .toUpperCase();

const istDay = (iso: string) => new Date(iso).getDate();

export function windowLabel(start: string, end: string, t: T = en) {
  const today = istDay(start) === istDay(new Date().toISOString());
  return t(
    `${istClock(start)} to ${istClock(end)} ${today ? 'today' : 'tomorrow'}`,
    `${today ? 'आज' : 'कल'} ${istClock(start)} से ${istClock(end)}`,
  );
}

/** What a cricket captain wants to know: go now, wait, or skip. */
/** Clean enough to play now. With a range, "good" means likely clean, not just a clean-looking middle. */
export const playableNow = (a: GroundAssessment) =>
  a.pm25 !== null && (a.chanceClean != null ? a.chanceClean >= 0.6 : a.category === 'Good' || a.category === 'Satisfactory');

export function airVerdict(a: GroundAssessment, f: AirForecast | null, t: T = en): { tone: Tone; title: string; sub: string } {
  const w = f?.windows[0];
  if (a.pm25 === null) {
    return {
      tone: 'neutral',
      title: t('No reading yet', 'अभी कोई रीडिंग नहीं'),
      sub: t('Refresh to fetch the forecast and nearby stations.', 'पूर्वानुमान और पास के स्टेशन देखने के लिए रिफ़्रेश करें।'),
    };
  }
  const band = (c: string) => t(c.toLowerCase(), BAND_HI[c]);
  // Say AQI, as the cards, map and windows do.
  const now = aqiFromPm25(a.pm25);
  const pct = (c: number) => (c > 0.99 ? 'over 99%' : c < 0.01 ? 'under 1%' : `${Math.round(c * 100)}%`);
  if (playableNow(a))
    return {
      tone: 'safe',
      title: t('Play now', 'अभी खेलें'),
      sub:
        a.chanceClean != null
          ? t(`AQI about ${now}, ${pct(a.chanceClean)} chance it's Satisfactory or better`, `AQI लगभग ${now}, संतोषजनक या बेहतर होने की ${pct(a.chanceClean)} संभावना`)
          : t(`AQI about ${now}, ${band(a.category)}`, `AQI लगभग ${now}, ${band(a.category)}`),
    };
  if (w && w.pm25 < a.pm25 * 0.8) {
    const wCat = categorise(w.pm25);
    const harsh = wCat === 'Very poor' || wCat === 'Severe';
    return {
      tone: harsh ? 'missed' : bandTone(wCat),
      title: harsh ? t('Keep practice indoors', 'प्रैक्टिस अंदर ही करें') : t(`Wait till ${istClock(w.start)}`, `${istClock(w.start)} तक रुकें`),
      sub: harsh
        ? t(
            `Even the cleanest window (${windowLabel(w.start, w.end, t)}) stays ${band(wCat)}`,
            `सबसे साफ़ समय (${windowLabel(w.start, w.end, t)}) में भी हवा ${band(wCat)} रहेगी`,
          )
        : t(
            `Cleanest ${windowLabel(w.start, w.end, t)}, AQI about ${aqiFromPm25(w.pm25)} against ${now} now${w.chanceClean != null ? `; ${pct(w.chanceClean)} chance it's Satisfactory` : ''}`,
            `सबसे साफ़ ${windowLabel(w.start, w.end, t)}, AQI लगभग ${aqiFromPm25(w.pm25)}, अभी ${now}${w.chanceClean != null ? `; संतोषजनक होने की ${pct(w.chanceClean)} संभावना` : ''}`,
          ),
    };
  }
  if (a.category === 'Very poor' || a.category === 'Severe') {
    return {
      tone: 'missed',
      title: t('Keep practice indoors', 'प्रैक्टिस अंदर ही करें'),
      sub: t(`AQI about ${now} and not clearing soon`, `AQI लगभग ${now}, जल्दी साफ़ नहीं होगी`),
    };
  }
  return {
    tone: 'tight',
    title: t('Short session only', 'बस छोटा सेशन'),
    sub: t(
      `AQI about ${now}, ${band(a.category)}, and no cleaner window ahead`,
      `AQI लगभग ${now}, ${band(a.category)}, आगे कोई साफ़ समय नहीं`,
    ),
  };
}
