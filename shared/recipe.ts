// Turning a spoken, hands-on cooking session into steps a first-timer can follow.

export interface RecipeStep {
  order: number;
  instruction: string;
  /** What to look, smell, hear or feel for before moving on. */
  cues: string[];
  /** Quantities said vaguely ("thoda sa") that someone should ask the cook about. */
  askTheCook: string[];
  /** Seconds into the video where this step happens, if known. */
  startSec?: number;
}

export interface StructuredRecipe {
  title: string;
  servings?: string;
  ingredients: { item: string; amount?: string; vague?: boolean }[];
  steps: RecipeStep[];
}

// Hindi, Hinglish and English phrases that stand in for a real measurement.
const VAGUE = [
  'thoda sa',
  'thoda',
  'thodi si',
  'andaaz se',
  'andaz se',
  'jitna chahiye',
  'swad anusar',
  'mutthi bhar',
  'chutki bhar',
  'ek chutki',
  'as needed',
  'a little',
  'a pinch',
  'to taste',
  'eyeball',
];

const VAGUE_RE = new RegExp(`\\b(${VAGUE.map((v) => v.replace(/ /g, '\\s+')).join('|')})\\b`, 'gi');

/** Vague-quantity phrases in a line of speech, normalised to lower case. */
export function findVagueQuantities(text: string): string[] {
  return [...new Set([...text.matchAll(VAGUE_RE)].map((m) => m[1].toLowerCase().replace(/\s+/g, ' ')))];
}

export interface TranscriptSegment {
  startSec: number;
  endSec: number;
  text: string;
}

/**
 * Pull timed segments out of an Amazon Transcribe result. Groups words into
 * roughly sentence-sized chunks so the agent can cite where a step happens.
 */
export function segmentsFromTranscribe(json: {
  results: { items: { type: string; start_time?: string; end_time?: string; alternatives: { content: string }[] }[] };
}): TranscriptSegment[] {
  const out: TranscriptSegment[] = [];
  let cur: TranscriptSegment | null = null;
  for (const item of json.results.items) {
    const word = item.alternatives[0]?.content ?? '';
    if (item.type === 'pronunciation') {
      const start = Number(item.start_time);
      const end = Number(item.end_time);
      if (!cur) cur = { startSec: start, endSec: end, text: word };
      else {
        cur.text += ` ${word}`;
        cur.endSec = end;
      }
    } else if (cur) {
      cur.text += word;
      if (/[.?!।]/.test(word) || cur.endSec - cur.startSec > 20) {
        out.push(cur);
        cur = null;
      }
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** Fill in vague-quantity flags the model may have missed. */
export function flagVagueness(recipe: StructuredRecipe): StructuredRecipe {
  return {
    ...recipe,
    ingredients: recipe.ingredients.map((i) => ({
      ...i,
      vague: i.vague || !i.amount || findVagueQuantities(i.amount).length > 0,
    })),
    steps: recipe.steps.map((s) => ({
      ...s,
      askTheCook: [...new Set([...s.askTheCook, ...findVagueQuantities(s.instruction)])],
    })),
  };
}
