// Reading and writing recipes in Cooklang, the open plain-text recipe format
// (cooklang.org). Parsing uses @tmlmt/cooklang-parser (MIT).

import { Recipe as CookRecipe } from '@tmlmt/cooklang-parser';
import { findVagueQuantities, type StructuredRecipe } from '../../../shared/recipe';
import { findTimers, servingCount } from '../../../shared/kitchen';

type Value = { type: string; value?: number | string; num?: number; den?: number };
type Quantity = { type: string; value?: Value; min?: Value; max?: Value };

const valueText = (v?: Value) => (!v ? '' : v.type === 'fraction' ? `${v.num}/${v.den}` : String(v.value ?? ''));

function quantityText(q: unknown): string {
  const v = q as Quantity | undefined;
  if (!v) return '';
  if (v.type === 'range') return `${valueText(v.min)}-${valueText(v.max)}`;
  return valueText(v.value);
}

/** A Cooklang document as one of our recipes. Throws if there is nothing usable in it. */
export function fromCooklang(text: string, fallbackTitle: string): StructuredRecipe {
  // The parser insists servings/yield are plain numbers; "4 to 5" is kept as words instead.
  let said: string | undefined;
  let parsed: CookRecipe;
  try {
    parsed = new CookRecipe(text);
  } catch (err) {
    if (!/should be numbers/.test(String(err))) throw err;
    parsed = new CookRecipe(
      text.replace(/^(servings|serves|yield):\s*(.+)$/gim, (_l, _k, v: string) => {
        said ??= v.trim();
        return '';
      }),
    );
  }
  const ingredients = parsed.ingredients.map((i) => {
    const amount = [quantityText(i.quantity), i.unit].filter(Boolean).join(' ').trim() || undefined;
    return { item: i.name[0].toUpperCase() + i.name.slice(1), amount, vague: !amount || findVagueQuantities(amount).length > 0 };
  });
  const steps = parsed.sections
    .flatMap((s) => s.content)
    .filter((c): c is Extract<(typeof parsed.sections)[number]['content'][number], { type: 'step' }> => c.type === 'step')
    .map((step, n) => {
      const instruction = step.items
        .map((it) => {
          if (it.type === 'text') return it.value;
          if (it.type === 'ingredient') return it.displayName;
          if (it.type === 'cookware') return parsed.cookware[it.index]?.name ?? '';
          if (it.type === 'timer') {
            const tm = parsed.timers[it.index];
            return tm ? `${quantityText(tm.duration)} ${tm.unit ?? ''}`.trim() : '';
          }
          return '';
        })
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      return { order: n + 1, instruction, cues: [], askTheCook: findVagueQuantities(instruction) };
    })
    .filter((s) => s.instruction);
  if (!steps.length && !ingredients.length) throw new Error('No steps or ingredients found. Mark ingredients like @ghee{2%tbsp}.');
  const meta = parsed.metadata as Record<string, unknown>;
  return {
    title: String(meta.title ?? fallbackTitle ?? 'Recipe'),
    servings: said ?? (meta.servings ? String(meta.servings) : undefined),
    ingredients,
    steps,
    method: 'cooklang',
  };
}

const esc = (s: string) => s.replace(/[{}]/g, '');

/** "1 1/2 cups" → "1 1/2%cups"; "thoda sa" stays as text. */
function cookQuantity(amount?: string) {
  if (!amount) return '';
  const m = amount.match(/^\s*([\d./\s½¼¾-]+?)\s*([^\d\s].*)?$/);
  return m && /\d|[½¼¾]/.test(m[1]) ? `${m[1].trim()}${m[2] ? `%${m[2].trim()}` : ''}` : amount;
}

/**
 * Our recipe as Cooklang. Each ingredient is marked where a step first
 * mentions it (by its name or the word in brackets); the rest go in a
 * "Gather" line. Durations become timers.
 */
export function toCooklang(recipe: StructuredRecipe, cook?: string | null): string {
  const steps = recipe.steps.map((s) => s.instruction);
  const unplaced: string[] = [];
  for (const ing of recipe.ingredients) {
    const main = ing.item.replace(/\s*\(.*\)\s*/, '').split(',')[0].trim();
    const last = main.split(/\s+/).pop() ?? '';
    const names = [main, ...(ing.item.match(/\(([^)]+)\)/)?.slice(1) ?? []), ...(last.length > 3 && last !== main ? [last] : [])].map((n) => n.trim()).filter(Boolean);
    const tag = (word: string) => `@${esc(word)}{${esc(cookQuantity(ing.amount))}}`;
    let placed = false;
    for (let i = 0; i < steps.length && !placed; i++) {
      for (const name of names) {
        const re = new RegExp(`(?<![\\p{L}@])(${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![\\p{L}])`, 'iu');
        if (re.test(steps[i])) {
          steps[i] = steps[i].replace(re, (w) => tag(w));
          placed = true;
          break;
        }
      }
    }
    if (!placed) unplaced.push(tag(names[0].toLowerCase()));
  }
  const timed = steps.map((s) =>
    findTimers(s).reduce((acc, tm) => acc.replace(tm.label, `~{${tm.label.replace(/\s*(?:minat|मिनट|minutes?|mins?)$/i, '%minutes').replace(/\s*(?:hours?|hrs?|ghante?|घंटे|घंटा)$/i, '%hours')}}`), s),
  );
  // Cooklang wants servings as a plain number.
  const serves = servingCount(recipe.servings);
  const front = ['---', `title: ${recipe.title}`, serves ? `servings: ${serves}` : '', cook ? `author: ${cook}` : '', '---'].filter(Boolean);
  return [...front, '', ...(unplaced.length ? [`Gather ${unplaced.join(', ')}.`, ''] : []), ...timed.flatMap((s) => [s, ''])].join('\n');
}
