// Ask Snowbear: questions about the day, answered only from facts the app has
// already worked out. A language model may pick facts and word the answer, but
// every number it writes must appear in the facts it cites, or the answer is
// thrown away and the plain rules below answer instead.

export type Topic = 'trains' | 'air' | 'blankets' | 'day';
export interface Fact {
  topic: Topic;
  text: string;
}
export interface Answer {
  answer: string;
  /** Indexes of the facts the answer rests on. */
  facts: number[];
  /** Who worded it: the model (checked) or the rules. */
  by: 'model' | 'rules';
}

export const MAX_QUESTION = 300;
export const MAX_FACTS = 40;
export const MAX_FACT = 300;

/** Trims what comes in from the page to the sizes the assistant accepts. */
export function tidy(question: string, facts: Fact[]): { question: string; facts: Fact[] } {
  return {
    question: question.replace(/\s+/g, ' ').trim().slice(0, MAX_QUESTION),
    facts: facts
      .slice(0, MAX_FACTS)
      .filter((f) => f && typeof f.text === 'string' && ['trains', 'air', 'blankets', 'day'].includes(f.topic))
      .map((f) => ({ topic: f.topic, text: f.text.replace(/\s+/g, ' ').trim().slice(0, MAX_FACT) })),
  };
}

const TOPIC_WORDS: Record<Exclude<Topic, 'day'>, string[]> = {
  trains: ['train', 'trains', 'connection', 'connect', 'late', 'delay', 'delayed', 'make', 'miss', 'catch', 'change', 'fog', 'foggy', 'journey', 'trip', 'arrive', 'arrival', 'reach', 'plan', 'station', 'platform', 'running'],
  air: ['air', 'aqi', 'pm2', 'pm', 'play', 'ground', 'grounds', 'smog', 'outside', 'outdoors', 'kids', 'children', 'practice', 'walk', 'run', 'cleanest', 'breathe', 'mask', 'pollution', 'match', 'cricket', 'football', 'park'],
  blankets: ['shelter', 'shelters', 'blanket', 'blankets', 'clothes', 'warm', 'donate', 'give', 'bed', 'beds', 'night', 'sweater', 'jacket', 'socks', 'pickup', 'collect', 'collection', 'need', 'needs', 'short', 'volunteer'],
};
const WHOLE_DAY = ['day', 'today', 'summary', 'everything', 'overall', 'anything', 'brief', 'morning', 'evening'];
const STOP = new Set(['the', 'and', 'for', 'can', 'will', 'are', 'is', 'my', 'what', 'when', 'where', 'which', 'how', 'does', 'did', 'should', 'there', 'any', 'today', 'now', 'with', 'about', 'this', 'that', 'get', 'out', 'too', 'yet', 'still', 'you', 'our', 'his', 'her', 'its', 'from', 'into', 'than', 'then', 'have', 'has', 'was', 'were', 'not']);

const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** Which facts answer a question, best first, by topic and shared words. */
export function pickFacts(question: string, facts: Fact[]): number[] {
  const q = words(question);
  const qs = new Set(q);
  const topics = (Object.keys(TOPIC_WORDS) as (keyof typeof TOPIC_WORDS)[]).filter((t) => TOPIC_WORDS[t].some((w) => qs.has(w)));
  const scored = facts.map((f, i) => {
    const fw = new Set(words(f.text));
    let score = 0;
    if (topics.includes(f.topic as keyof typeof TOPIC_WORDS)) score += 3;
    // Names and train numbers count most: "Shivaji Ground", "12560".
    for (const w of qs) if (w.length >= 3 && !STOP.has(w) && fw.has(w)) score += /\d/.test(w) ? 4 : 2;
    return { i, score };
  });
  const hits = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.i - b.i);
  if (hits.length) {
    const top = hits[0].score;
    return hits.filter((h) => h.score >= Math.max(3, top - 2)).slice(0, 3).map((h) => h.i);
  }
  // "How's my day?": the first fact of each topic.
  if (!q.length || q.some((w) => WHOLE_DAY.includes(w))) {
    const seen = new Set<Topic>();
    return facts.flatMap((f, i) => (f.topic !== 'day' && !seen.has(f.topic) && seen.add(f.topic) ? [i] : []));
  }
  return [];
}

export const NOTHING = "Snowbear only knows today's trains, air and night shelters, and nothing there answers that.";

/** The plain answer: the picked facts, as they are. */
export function ruleAnswer(question: string, facts: Fact[]): Answer {
  const picked = pickFacts(question, facts);
  if (!picked.length) return { answer: NOTHING, facts: [], by: 'rules' };
  return { answer: picked.map((i) => sentence(facts[i].text)).join(' '), facts: picked, by: 'rules' };
}

const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

/** Numbers as written: 45, 4:30, 2.5, 12560. Times and decimals count as one. */
const numbers = (s: string) => (s.match(/\d+(?:[.:]\d+)?/g) ?? []).map((n) => n.replace(/^0+(?=\d)/, ''));

/**
 * Whether a worded answer keeps to its facts: it cites facts that exist, and
 * every number in it appears in those facts (or in the question). Returns why not.
 */
export function checkAnswer(answer: string, cited: number[], facts: Fact[], question = ''): string | null {
  if (!answer.trim()) return 'empty';
  if (cited.some((i) => !Number.isInteger(i) || i < 0 || i >= facts.length)) return 'cites a fact that does not exist';
  const allowed = new Set([...cited.flatMap((i) => numbers(facts[i].text)), ...numbers(question)]);
  const stray = numbers(answer).filter((n) => !allowed.has(n));
  return stray.length ? `numbers not in the facts: ${stray.join(', ')}` : null;
}

/** What the model is told. Facts are numbered from 0. */
export function prompt(question: string, facts: Fact[]): { system: string; user: string } {
  return {
    system: [
      'You answer questions about one person\'s day in winter in north India: their trains in fog, the air at the grounds where their children play, and night shelters short of warm clothes.',
      'Use only the numbered facts given. Never add a number, time, place, train or advice that is not in them. Write numbers in digits exactly as the facts write them.',
      'If no fact answers the question, say so in one sentence and cite nothing.',
      'Answer in at most 3 short, plain sentences, speaking to the person as "you".',
      'Reply with JSON only, no other text: {"facts": [the numbers of the facts you used], "answer": "..."}',
    ].join('\n'),
    user: `Facts:\n${facts.map((f, i) => `${i}. (${f.topic}) ${f.text}`).join('\n')}\n\nQuestion: ${question}`,
  };
}

/** Reads the model's JSON reply, tolerating a code fence around it. */
export function readReply(text: string): { facts: number[]; answer: string } | null {
  const body = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  try {
    const parsed = JSON.parse(body) as { facts?: unknown; answer?: unknown };
    if (typeof parsed.answer !== 'string' || !Array.isArray(parsed.facts)) return null;
    return { answer: parsed.answer.trim(), facts: parsed.facts.map(Number) };
  } catch {
    return null;
  }
}
