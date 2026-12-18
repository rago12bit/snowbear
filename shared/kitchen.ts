// Small kitchen helpers: timers spoken in a step, scaling amounts, and what
// home measures like "ek katori" roughly come to.

const NUMBER_WORDS: Record<string, number> = {
  aadha: 0.5, half: 0.5, ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4, paanch: 5, panch: 5, five: 5,
  chhe: 6, che: 6, six: 6, saat: 7, seven: 7, aath: 8, eight: 8, nau: 9, nine: 9, das: 10, ten: 10, pandrah: 15, fifteen: 15,
  bees: 20, twenty: 20, pachchis: 25, tees: 30, thirty: 30, chalis: 40, forty: 40, pachas: 50,
};
const NUM = `(\\d+(?:\\.\\d+)?|${Object.keys(NUMBER_WORDS).join('|')})`;
const UNIT = '(seconds?|secs?|minutes?|mins?|minat|मिनट|hours?|hrs?|ghante?|घंटे|घंटा)';
const TIMER_RE = new RegExp(`(?<![\\p{L}\\d])${NUM}(?:\\s*(?:-|–|to|se|से)\\s*${NUM})?\\s*${UNIT}(?![\\p{L}])`, 'giu');

const num = (s: string) => NUMBER_WORDS[s.toLowerCase()] ?? Number(s);

export interface StepTimer {
  /** What the step said, e.g. "8-10 minutes". */
  label: string;
  /** Seconds, using the longer end of a range. */
  seconds: number;
}

/** Durations mentioned in a step: "10 minute", "5-7 min", "das minat", "आधा घंटा" style phrasing. */
export function findTimers(text: string): StepTimer[] {
  const out: StepTimer[] = [];
  for (const m of text.matchAll(TIMER_RE)) {
    const unit = m[3].toLowerCase();
    const per = /^(h|ghant|घं)/.test(unit) ? 3600 : /^s/.test(unit) ? 1 : 60;
    const value = Math.max(num(m[1]), m[2] ? num(m[2]) : 0);
    if (!Number.isFinite(value) || value <= 0 || value * per > 6 * 3600) continue;
    out.push({ label: m[0].trim(), seconds: Math.round(value * per) });
  }
  return out;
}

const FRACTIONS: [number, string][] = [
  [0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾'],
];
const UNICODE_FRAC: Record<string, number> = { '¼': 0.25, '½': 0.5, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };

/** 1.5 → "1½", 0.33 → "⅓", 2.4 → "2.4". */
export function prettyNumber(n: number): string {
  const whole = Math.floor(n + 1e-9);
  const rest = n - whole;
  if (rest < 0.04) return String(whole);
  const frac = FRACTIONS.find(([v]) => Math.abs(v - rest) < 0.04);
  if (frac) return `${whole || ''}${frac[1]}`;
  return n >= 10 ? String(Math.round(n)) : String(Math.round(n * 10) / 10);
}

/**
 * Scale the number at the front of an amount ("1 1/2 cups", "2-3 tbsp", "½ kg").
 * Amounts with no number ("thoda sa") come back as they were.
 */
export function scaleAmount(amount: string | undefined, factor: number): string | undefined {
  if (!amount || factor === 1) return amount;
  const m = amount.match(/^\s*(\d+(?:\.\d+)?)?\s*(?:(\d+)\/(\d+)|([¼½¾⅓⅔]))?(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?(.*)$/);
  if (!m || (!m[1] && !m[2] && !m[4])) return amount;
  const base = Number(m[1] ?? 0) + (m[2] ? Number(m[2]) / Number(m[3]) : 0) + (m[4] ? UNICODE_FRAC[m[4]] : 0);
  const head = prettyNumber(base * factor);
  const upper = m[5] ? `–${prettyNumber(Number(m[5]) * factor)}` : '';
  const rest = m[6].trim();
  return rest ? `${head}${upper} ${rest}` : `${head}${upper}`;
}

/** The serving count at the front of "4 people" or "serves 2-3". */
export function servingCount(servings?: string): number | null {
  const m = servings?.match(/\d+/);
  return m ? Number(m[0]) : null;
}

/** Home measures, roughly. Vessels differ from house to house, so these are starting points. */
export const MEASURES: { name: string; hi: string; about: string }[] = [
  { name: 'Ek chutki', hi: 'एक चुटकी', about: 'a pinch, about ⅛ teaspoon' },
  { name: 'Chhota chammach', hi: 'छोटा चम्मच', about: 'a teaspoon, 5 ml' },
  { name: 'Bada chammach', hi: 'बड़ा चम्मच', about: 'a tablespoon, 15 ml' },
  { name: 'Mutthi bhar', hi: 'मुट्ठी भर', about: 'a handful, about ¼ cup' },
  { name: 'Ek katori', hi: 'एक कटोरी', about: 'a small bowl, about 150 ml' },
  { name: 'Ek glass', hi: 'एक गिलास', about: 'about 250 ml, one cup' },
  { name: 'Ek kilo gajar', hi: 'एक किलो गाजर', about: 'about 8 to 10 medium carrots' },
];
