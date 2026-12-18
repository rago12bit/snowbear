// A model-free way to turn spoken cooking commentary into a usable recipe.
// Used when the language model is unavailable. It keeps the cook's own words
// rather than translating, but still splits steps, pulls out cues and
// ingredients, and flags the vague quantities to ask about.

import { WORD_END, WORD_START, findVagueQuantities, type RecipeStep, type StructuredRecipe, type TranscriptSegment } from './recipe.ts';

// Common ingredient names as cooks say them: [display name, ...spoken forms],
// romanised and in Devanagari (what Hindi dictation produces).
const INGREDIENTS: string[][] = [
  ['Carrots (gajar)', 'gajar', 'gaajar', 'carrots?', 'गाजर'],
  ['Milk (doodh)', 'doodh', 'dudh', 'milk', 'दूध'],
  ['Ghee', 'ghee', 'ghi', 'घी'],
  ['Sugar (cheeni)', 'cheeni', 'chini', 'shakkar', 'sugar', 'चीनी', 'शक्कर'],
  ['Jaggery (gud)', 'gud', 'gur', 'jaggery', 'गुड़'],
  ['Cardamom (elaichi)', 'elaichi', 'ilaichi', 'cardamoms?', 'इलायची'],
  ['Cashews (kaju)', 'kaju', 'cashews?', 'काजू'],
  ['Almonds (badam)', 'badam', 'baadam', 'almonds?', 'बादाम'],
  ['Raisins (kishmish)', 'kishmish', 'raisins?', 'किशमिश'],
  ['Khoya', 'khoya', 'mawa', 'khoa', 'खोया', 'मावा'],
  ['Saffron (kesar)', 'kesar', 'saffron', 'केसर'],
  ['Salt (namak)', 'namak', 'salt', 'नमक'],
  ['Turmeric (haldi)', 'haldi', 'turmeric', 'हल्दी'],
  ['Red chilli (lal mirch)', 'lal mirch', 'red chill?i(?: powder)?', 'लाल मिर्च'],
  ['Green chilli (hari mirch)', 'hari mirch', 'green chill?ies?', 'हरी मिर्च'],
  ['Cumin (jeera)', 'jeera', 'zeera', 'cumin', 'जीरा'],
  ['Mustard seeds (rai)', 'rai', 'sarson', 'mustard seeds?', 'राई', 'सरसों'],
  ['Coriander (dhaniya)', 'dhaniya', 'dhania', 'coriander', 'धनिया'],
  ['Garam masala', 'garam masala', 'गरम मसाला'],
  ['Asafoetida (hing)', 'hing', 'heeng', 'asafoetida', 'हींग'],
  ['Ginger (adrak)', 'adrak', 'ginger', 'अदरक'],
  ['Garlic (lahsun)', 'lahsun', 'lehsun', 'garlic', 'लहसुन'],
  ['Onion (pyaaz)', 'pyaaz', 'pyaz', 'kanda', 'onions?', 'प्याज़', 'प्याज'],
  ['Tomato (tamatar)', 'tamatar', 'tomatoe?s?', 'टमाटर'],
  ['Potato (aloo)', 'aloo', 'alu', 'potatoe?s?', 'आलू'],
  ['Peas (matar)', 'matar', 'mattar', 'peas', 'मटर'],
  ['Spinach (palak)', 'palak', 'spinach', 'पालक'],
  ['Cauliflower (gobhi)', 'gobhi', 'gobi', 'cauliflower', 'गोभी'],
  ['Fenugreek (methi)', 'methi', 'fenugreek', 'मेथी'],
  ['Mint (pudina)', 'pudina', 'mint', 'पुदीना'],
  ['Lemon (nimbu)', 'nimbu', 'nimboo', 'lemon', 'नींबू'],
  ['Paneer', 'paneer', 'पनीर'],
  ['Curd (dahi)', 'dahi', 'curd', 'yogh?urt', 'दही'],
  ['Cream (malai)', 'malai', 'cream', 'मलाई'],
  ['Butter (makhan)', 'makhan', 'makkhan', 'butter', 'मक्खन'],
  ['Oil (tel)', 'tel', 'oil', 'तेल'],
  ['Wheat flour (atta)', 'atta', 'aata', 'wheat flour', 'आटा'],
  ['Refined flour (maida)', 'maida', 'all[- ]purpose flour', 'मैदा'],
  ['Gram flour (besan)', 'besan', 'gram flour', 'बेसन'],
  ['Semolina (suji)', 'suji', 'sooji', 'rava', 'semolina', 'सूजी', 'रवा'],
  ['Rice (chawal)', 'chawal', 'chaawal', 'rice', 'चावल'],
  // "daal do / daal ke" means "put in", so only bare dal and named lentils count.
  ['Lentils (dal)', String.raw`dal(?!\s+(?:do|de|ke|kar|dijiye|diya|den|dena)\b)`, 'moong', 'masoor', 'arhar', 'toor', 'lentils?', 'दाल', 'मूंग', 'मसूर', 'अरहर'],
  ['Flattened rice (poha)', 'poha', 'पोहा'],
  ['Sago (sabudana)', 'sabudana', 'साबूदाना'],
  ['Peanuts (moongphali)', 'moongphali', 'mungfali', 'peanuts?', 'मूंगफली'],
  ['Curry leaves (kadi patta)', 'kadi patt?a', 'curry patt?a', 'curry leaves', 'कढ़ी पत्ता', 'करी पत्ता'],
  ['Water (paani)', 'paani', 'pani', 'water', 'पानी'],
];

const NUM = String.raw`[\d०-९]+(?:[.,/][\d०-९]+)?|aadha|adha|half|dedh|dhai|ek|do|teen|char|chaar|paanch|panch|one|two|three|four|five|आधा|आधी|डेढ़|ढाई|एक|दो|तीन|चार|पांच|पाँच`;
const UNIT = String.raw`kg|kilo|kilos|g|gm|gms|grams?|litres?|liters?|l|ml|cups?|katori|katoris|chammach|chamach|chamche|spoons?|tbsp|tsp|tablespoons?|teaspoons?|glass|glasses|pieces?|packets?|किलो|ग्राम|लीटर|कप|कटोरी|चम्मच|गिलास`;
const AMOUNT_BEFORE = new RegExp(String.raw`${WORD_START}((?:${NUM})\s*(?:${UNIT})?)\s*$`, 'iu');
const AMOUNT_AFTER = new RegExp(String.raw`^\s*(?:,\s*)?((?:${NUM})\s*(?:${UNIT}))${WORD_END}`, 'iu');

const INGREDIENT_RES = INGREDIENTS.map(([name, ...forms]) => ({
  name,
  re: new RegExp(String.raw`${WORD_START}(?:${forms.map((f) => f.normalize('NFC')).join('|')})${WORD_END}`, 'iu'),
}));

// Clauses that tell you when to move on: "jab tak ghee alag na ho jaye", "until golden".
// In "jab X, tab Y" only X is the cue; Y is the action.
const CUE_RE = new RegExp(
  String.raw`${WORD_START}(?:jab\s+tak|jab|until|till|tab\s+tak|when\s+(?:it|they|the)|once\s+(?:it|they|the)|जब\s+तक|जब|तब\s+तक)${WORD_END}(?:(?!\s(?:tab|तब)${WORD_END})[^,.;।!?])*`,
  'giu',
);
const SENSE_RE = new RegExp(
  String.raw`${WORD_START}(?:golden|brown|bhoora|soft|naram|thick|gadha|glossy|chamak|khushboo|smell|aroma|bubbles?|ubaal|boil|crisp|kurkura|sticky|alag|separate|leaves the sides|kinare chhod|सुनहरा|भूरा|नरम|गाढ़ा|चमक|खुशबू|उबाल|अलग|किनारे)${WORD_END}`.normalize('NFC'),
  'iu',
);

const sentences = (text: string) =>
  text
    .normalize('NFC')
    .split(/(?<=[.?!])\s+|(?<=।)\s*|\n+|\s+(?=(?:phir|fir|uske baad|iske baad|then|after that|next|फिर|उसके बाद|इसके बाद)(?![\p{L}\p{M}]))/iu)
    .map((s) => s.trim().replace(/^[,;\s]+/, ''))
    .filter(Boolean);

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The amount said next to an ingredient in one sentence, if any. */
function amountNear(sentence: string, index: number, length: number): string | undefined {
  const before = sentence.slice(0, index).match(AMOUNT_BEFORE)?.[1];
  if (before && /[\d०-९]|\p{L}{2,}/u.test(before)) return before.trim();
  return sentence.slice(index + length).match(AMOUNT_AFTER)?.[1]?.trim();
}

/** The vague phrase said closest before an ingredient ("thodi si elaichi"), else the first after it. */
function vagueNear(sentence: string, index: number, phrases: string[]): string | undefined {
  const lower = sentence.toLowerCase();
  const at = phrases.map((p) => ({ p, i: lower.lastIndexOf(p, index) })).filter((x) => x.i >= 0);
  if (at.length) return at.sort((a, b) => b.i - a.i)[0].p;
  return phrases[0];
}

/**
 * Structure a recipe from plain transcript text, or from timed segments
 * (so each step can link back to the moment in the recording).
 */
export function structureFromText(title: string, input: string | TranscriptSegment[]): StructuredRecipe {
  const parts: { text: string; startSec?: number }[] =
    typeof input === 'string'
      ? sentences(input).map((text) => ({ text }))
      : input.flatMap((seg) => sentences(seg.text).map((text) => ({ text, startSec: seg.startSec })));

  const ingredients = new Map<string, { item: string; amount?: string; vague?: boolean }>();
  const steps: RecipeStep[] = [];

  for (const { text, startSec } of parts) {
    const vague = findVagueQuantities(text);
    for (const { name, re } of INGREDIENT_RES) {
      const m = text.match(re);
      if (!m || m.index === undefined || ingredients.has(name)) continue;
      const amount = amountNear(text, m.index, m[0].length);
      ingredients.set(name, amount ? { item: name, amount } : { item: name, amount: vagueNear(text, m.index, vague), vague: true });
    }

    const cues = [...text.matchAll(CUE_RE)].map((c) => c[0].trim());
    if (cues.length === 0 && SENSE_RE.test(text)) cues.push(text.replace(/[.।!?]+$/, ''));

    // Very short fragments ("haan", "theek hai") join the previous step.
    const words = text.split(/\s+/).length;
    const last = steps[steps.length - 1];
    if (words < 4 && last) {
      last.instruction += ` ${text}`;
      last.cues.push(...cues);
      last.askTheCook = [...new Set([...last.askTheCook, ...vague])];
      continue;
    }
    steps.push({ order: steps.length + 1, instruction: capitalise(text), cues, askTheCook: vague, startSec });
  }

  return {
    title,
    ingredients: [...ingredients.values()].map((i) => ({ ...i, vague: i.vague || !i.amount })),
    steps,
    method: 'rules',
  };
}
