// What the air means for a game, not just whether to go: how hard and how
// long, for who is playing. India's National AQI bands with CPCB's health
// notes (Moderate already troubles children and people with asthma), turned
// into the kind of activity guidance AirNow gives schools.

export type Group = 'adults' | 'kids' | 'asthma';
export type PlayLevel = 'normal' | 'breaks' | 'light' | 'indoors';

export const GROUPS: { id: Group; label: string; hi: string }[] = [
  { id: 'kids', label: 'Kids', hi: 'बच्चे' },
  { id: 'adults', label: 'Adults', hi: 'बड़े' },
  { id: 'asthma', label: 'Asthma', hi: 'अस्थमा' },
];

/** The highest AQI at which each level still holds, per group. Above the last: indoors. */
const LIMITS: Record<Group, [PlayLevel, number][]> = {
  adults: [
    ['normal', 100],
    ['breaks', 200],
    ['light', 300],
  ],
  kids: [
    ['normal', 100],
    ['breaks', 150],
    ['light', 200],
  ],
  asthma: [
    ['normal', 50],
    ['breaks', 100],
    ['light', 150],
  ],
};

export function playLevel(aqi: number, group: Group): PlayLevel {
  return LIMITS[group].find(([, max]) => aqi <= max)?.[0] ?? 'indoors';
}

/** Lower is better. */
export const LEVEL_RANK: Record<PlayLevel, number> = { normal: 0, breaks: 1, light: 2, indoors: 3 };

export const PLAY_TEXT: Record<PlayLevel, { en: string; hi: string; detailEn: string; detailHi: string }> = {
  normal: { en: 'Play as normal', hi: 'आम तरह खेलें', detailEn: 'A full game is fine.', detailHi: 'पूरा खेल ठीक है।' },
  breaks: {
    en: 'Shorter games, more breaks',
    hi: 'छोटे खेल, ज़्यादा आराम',
    detailEn: 'Keep it under an hour, rest every 15 minutes, and drink water.',
    detailHi: 'एक घंटे से कम खेलें, हर 15 मिनट आराम करें, पानी पिएँ।',
  },
  light: {
    en: 'Light play only',
    hi: 'बस हल्का खेल',
    detailEn: 'Catching, fielding or a walk, not running drills. 30 minutes at most.',
    detailHi: 'कैच, फ़ील्डिंग या टहलना, दौड़ वाली ड्रिल नहीं। ज़्यादा से ज़्यादा 30 मिनट।',
  },
  indoors: {
    en: 'Keep it indoors',
    hi: 'अंदर ही खेलें',
    detailEn: 'Move the game inside, with the windows shut.',
    detailHi: 'खेल अंदर कर लें, खिड़कियाँ बंद रखें।',
  },
};

/** A mask for the trip there once the air turns Poor: cloth doesn't stop PM2.5. */
export const needsMask = (aqi: number) => aqi > 200;

/**
 * Delhi's Graded Response Action Plan stage the AQI points to: I from 201,
 * II from 301, III from 401, IV above 450. Only CAQM's order makes it
 * official, so callers say "likely".
 */
export function grapStage(aqi: number): 0 | 1 | 2 | 3 | 4 {
  if (aqi > 450) return 4;
  if (aqi > 400) return 3;
  if (aqi > 300) return 2;
  if (aqi > 200) return 1;
  return 0;
}

/**
 * The first hour from `hours` (in order) at which `group` can play at its
 * best level among the coming daylight hours. Null when no hour is known.
 */
export function bestHourFor(hours: { ms: number; aqi: number | null; dark: boolean }[], group: Group): { ms: number; aqi: number; level: PlayLevel } | null {
  const light = hours.filter((h) => !h.dark && h.aqi !== null) as { ms: number; aqi: number; dark: boolean }[];
  if (!light.length) return null;
  const best = Math.min(...light.map((h) => LEVEL_RANK[playLevel(h.aqi, group)]));
  const h = light.find((x) => LEVEL_RANK[playLevel(x.aqi, group)] === best)!;
  return { ms: h.ms, aqi: h.aqi, level: playLevel(h.aqi, group) };
}

/** Play sessions logged on this phone, for the week's tally. */
export interface PlayLog {
  at: string;
  minutes: number;
  aqi: number | null;
  ground: string;
}

/** Hours outside in the last 7 days, and how many of them were in Satisfactory air or better. */
export function weekTally(log: PlayLog[], nowMs = Date.now()): { hours: number; cleanHours: number; sessions: number } {
  const week = log.filter((l) => nowMs - Date.parse(l.at) <= 7 * 86_400_000 && Date.parse(l.at) <= nowMs);
  const sum = (xs: PlayLog[]) => Math.round((xs.reduce((n, l) => n + l.minutes, 0) / 60) * 10) / 10;
  return { hours: sum(week), cleanHours: sum(week.filter((l) => l.aqi !== null && l.aqi <= 100)), sessions: week.length };
}
