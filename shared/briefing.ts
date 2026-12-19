// What the bear on the home screen says: the day in a few lines, most
// pressing first, and where to go next. Built only from the verdicts the app
// has already worked out, so every number in it is one the app can show.

export type BriefTone = 'missed' | 'tight' | 'safe' | 'neutral';
export type BriefTab = 'fog' | 'air' | 'relief' | 'today';

export interface BriefInput {
  /** The most pressing journey's verdict, as tripVerdict words it. */
  train: { level: 'missed' | 'tight' | 'safe'; title: string; sub: string } | null;
  /** The best ground's verdict, as airVerdict words it. */
  air: { tone: BriefTone; title: string; sub: string; ground: string } | null;
  /** coldLow: the coldest low tonight at a shelter still asking, °C, when known. */
  blankets: { asked: number; short: number; waiting: number; coldLow?: number | null };
  unread: number;
}

export interface BriefLine {
  tab: Exclude<BriefTab, 'today'>;
  tone: BriefTone;
  /** The whole line, as read aloud. */
  text: string;
  /** The line split for the screen: a short headline and its detail. */
  title: string;
  sub: string;
  /** Where tapping it goes, in words. */
  action: string;
}

export interface BriefAction {
  tab: BriefTab;
  label: string;
  tone: BriefTone;
  /** Shown as a badge: unread alerts on Today's map. */
  count?: number;
}

export interface Brief {
  /** Empty when there's nothing to watch yet: the bear introduces itself instead. */
  lines: BriefLine[];
  actions: BriefAction[];
  /** The lines as one passage, for reading aloud. */
  spoken: string;
}

/** Tonight's low at or under this, °C, and the blankets line leads. */
export const COLD_NIGHT_C = 6.4;

const RANK: Record<BriefTone, number> = { missed: 0, tight: 1, safe: 2, neutral: 3 };
const sentence = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const INTRO =
  "I'm Snowbear. I get warm clothes to night shelters that ask, find the cleanest hours to play outside, and watch your trains for fog delays. Where shall we start?";

export function brief(i: BriefInput, greeting = ''): Brief {
  const label: Record<Exclude<BriefTab, 'today'>, string> = {
    fog: i.train ? 'See my train' : 'Add a journey',
    air: i.air ? 'Plan play time' : 'Add a ground',
    relief: i.blankets.short > 0 ? 'Carry blankets' : 'Help a shelter',
  };
  const lines: BriefLine[] = [];
  if (i.blankets.short > 0) {
    const waiting = i.blankets.waiting > 0 ? `, and ${plural(i.blankets.waiting, 'item')} ${i.blankets.waiting === 1 ? 'is' : 'are'} waiting for pickup` : '';
    // A cold night, about 6°C or below, makes the shelters' asks the day's most pressing line.
    const low = i.blankets.coldLow;
    const cold = low != null && low <= COLD_NIGHT_C ? `${Math.round(low)}°C tonight: ` : '';
    const still = `${plural(i.blankets.short, 'night shelter')} still ${i.blankets.short === 1 ? 'needs' : 'need'} warm clothes`;
    lines.push({
      tab: 'relief',
      tone: cold ? 'missed' : 'tight',
      text: `${cold}${still}${waiting}.`,
      title: `${cold}${still}`,
      sub: i.blankets.waiting > 0 ? `${plural(i.blankets.waiting, 'item')} ${i.blankets.waiting === 1 ? 'is' : 'are'} waiting for pickup` : 'Nothing is waiting at collection points yet',
      action: label.relief,
    });
  } else if (i.blankets.asked > 0) {
    lines.push({
      tab: 'relief',
      tone: 'safe',
      text: 'Every night shelter that asked for warm clothes is covered.',
      title: 'Every shelter that asked is covered',
      sub: 'Warm clothes are on the way to each one',
      action: label.relief,
    });
  }
  if (i.air)
    lines.push({
      tab: 'air',
      tone: i.air.tone,
      text: `${i.air.ground}: ${sentence(lower(i.air.title))} ${sentence(upper(i.air.sub))}`,
      title: `${upper(i.air.title)} at ${i.air.ground}`,
      sub: upper(i.air.sub),
      action: label.air,
    });
  if (i.train)
    lines.push({
      tab: 'fog',
      tone: i.train.level,
      text: `${sentence(i.train.title)} ${sentence(upper(i.train.sub))}`,
      title: i.train.title,
      sub: upper(i.train.sub),
      action: label.fog,
    });
  // Most pressing first; a stable sort keeps blankets, air, trains otherwise.
  lines.sort((a, b) => RANK[a.tone] - RANK[b.tone]);

  const shown = lines.map((l) => l.tab);
  const actions: BriefAction[] = [
    ...lines.map((l) => ({ tab: l.tab, label: label[l.tab], tone: l.tone })),
    ...(['relief', 'air', 'fog'] as const).filter((t) => !shown.includes(t)).map((t) => ({ tab: t, label: label[t], tone: 'neutral' as const })),
  ];
  if (lines.length) actions.push({ tab: 'today', label: "Today's map", tone: i.unread ? 'tight' : 'neutral', ...(i.unread ? { count: i.unread } : {}) });

  const said = lines.length ? lines.map((l) => l.text).join(' ') : INTRO;
  return { lines, actions, spoken: greeting ? `${sentence(greeting)} ${said}` : said };
}
