import { useEffect, useState } from 'react';
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';
import { Check, ChefHat, Copy, Download, MessageCircle, Minus, Pencil, Plus, Timer, Trash2, X } from 'lucide-react';
import { findVagueQuantities, type StructuredRecipe } from '../../../shared/recipe';
import { findTimers, scaleAmount, servingCount } from '../../../shared/kitchen';
import { client, errorText, parseJson, type Model } from '../../lib/amplify';
import { Button, ErrorNote, Input, Signal, TextArea, cx } from '../../lib/ui';
import { STATUS, WordsBox, openAsks } from './parts';
import { toCooklang } from './cooklang';

type Recipe = Model<'Recipe'>;

/** Questions for the cook, one per vague amount. */
export function questionsFor(recipe: StructuredRecipe): string[] {
  return [
    ...recipe.ingredients.filter((i) => i.vague).map((i) => `How much ${i.item.toLowerCase()}${i.amount ? ` when you say "${i.amount}"` : ''}?`),
    ...recipe.steps.flatMap((s) =>
      s.askTheCook.filter((q) => !recipe.ingredients.some((i) => i.vague && i.amount === q)).map((q) => `Step ${s.order}: what does "${q}" mean in cups or spoons?`),
    ),
  ];
}

export const whatsappLink = (recipe: StructuredRecipe) =>
  `https://wa.me/?text=${encodeURIComponent(`Making ${recipe.title} your way. A few questions:\n${questionsFor(recipe).map((q) => `- ${q}`).join('\n')}`)}`;

const words = (item: string) => {
  const main = item.replace(/\s*\(.*\)\s*/, '').split(',')[0].trim();
  return [main, ...(item.match(/\(([^)]+)\)/)?.slice(1) ?? []), main.split(/\s+/).pop() ?? ''].filter((w) => w.length > 2).map((w) => w.toLowerCase());
};

/** Set an ingredient's amount, and put the answer into any step that said it vaguely. */
function answerIngredient(recipe: StructuredRecipe, index: number, amount: string): StructuredRecipe {
  const ing = recipe.ingredients[index];
  const old = ing.amount;
  const names = words(ing.item);
  return {
    ...recipe,
    method: 'edited',
    ingredients: recipe.ingredients.map((x, i) => (i === index ? { ...x, amount: amount || undefined, vague: !amount || findVagueQuantities(amount).length > 0 } : x)),
    steps: recipe.steps.map((s) => {
      if (!old || !s.askTheCook.some((q) => q.toLowerCase() === old.toLowerCase())) return s;
      const lower = s.instruction.toLowerCase();
      if (!names.some((n) => lower.includes(n))) return s;
      const said = new RegExp(old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const name = names.find((n) => lower.includes(n))!;
      // Swap the vague words for the answer, or put the answer beside the ingredient's name.
      const instruction = said.test(s.instruction)
        ? s.instruction.replace(said, amount)
        : s.instruction.replace(new RegExp(`(${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'i'), `$1 (${amount})`);
      return { ...s, instruction, askTheCook: findVagueQuantities(instruction) };
    }),
  };
}

const renumber = (steps: StructuredRecipe['steps']) => steps.map((s, i) => ({ ...s, order: i + 1 }));

/** Everything about one recipe, editable: amounts, steps, names. Opens as a side panel. */
export function RecipeSheet({ recipe, onClose, onCook }: { recipe: Recipe | null; onClose: () => void; onCook: () => void }) {
  // Keep the last recipe while the panel animates out.
  const [shown, setShown] = useState(recipe);
  useEffect(() => {
    if (recipe) setShown(recipe);
  }, [recipe]);

  return (
    <Dialog open={!!recipe} onClose={onClose} className="relative z-[1200]">
      <DialogBackdrop transition className="fixed inset-0 bg-ink/30 backdrop-blur-[2px] transition duration-300 ease-out data-[closed]:opacity-0" />
      <div className="fixed inset-0 flex justify-end">
        <DialogPanel
          transition
          className="flex h-full w-full max-w-xl flex-col bg-paper shadow-[-20px_0_60px_-20px_rgb(15_33_64/0.4)] transition duration-300 ease-out data-[closed]:translate-x-full sm:rounded-l-3xl"
        >
          {shown && <Body key={shown.id} recipe={shown} onClose={onClose} onCook={onCook} />}
        </DialogPanel>
      </div>
    </Dialog>
  );
}

function Body({ recipe, onClose, onCook }: { recipe: Recipe; onClose: () => void; onCook: () => void }) {
  const data = parseJson<StructuredRecipe>(recipe.recipe);
  const status = STATUS[recipe.status ?? 'UPLOADING'];
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingHead, setEditingHead] = useState(false);
  const [title, setTitle] = useState(data?.title || recipe.title);
  const [cook, setCook] = useState(recipe.cook ?? '');
  const base = servingCount(data?.servings);
  const [serves, setServes] = useState(base ?? 1);
  const factor = base ? serves / base : serves;

  const save = async (next: StructuredRecipe, extra: Partial<{ title: string; cook: string | null }> = {}) => {
    const { errors } = await client.models.Recipe.update({ id: recipe.id, recipe: JSON.stringify(next), title: next.title, ...extra });
    setError(errors ? errorText(errors) : null);
    if (!errors) {
      setSaved(true);
      setTimeout(() => setSaved(false), 1600);
    }
  };

  const remove = async () => {
    const { errors } = await client.models.Recipe.delete({ id: recipe.id });
    if (errors) return setError(errorText(errors));
    onClose();
  };

  const download = () => {
    if (!data) return;
    const blob = new Blob([toCooklang(data, recipe.cook)], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${data.title.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.cook`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!data) return;
    const text = [
      data.title + (recipe.cook ? `, ${recipe.cook}'s way` : ''),
      '',
      ...data.ingredients.map((i) => `- ${i.item}${i.amount ? `: ${scaleAmount(i.amount, factor)}` : ''}`),
      '',
      ...data.steps.map((s) => `${s.order}. ${s.instruction}`),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setError('Copying is blocked here. Use Download instead.');
    }
  };

  const questions = data ? questionsFor(data) : [];

  return (
    <>
      <header className="flex items-start gap-3 border-b border-line bg-white/70 px-5 py-4 sm:rounded-tl-3xl">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm text-muted">
            <Signal tone={status.tone} size={8} />
            {status.text}
            {saved && (
              <span className="reveal ml-1 inline-flex items-center gap-1 text-go">
                <Check size={14} /> Saved
              </span>
            )}
          </p>
          {editingHead ? (
            <form
              className="reveal mt-2 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                setEditingHead(false);
                if (data) void save({ ...data, title }, { cook: cook || null });
                else void client.models.Recipe.update({ id: recipe.id, title, cook: cook || null });
              }}
            >
              <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Dish name" required />
              <Input value={cook} onChange={(e) => setCook(e.target.value)} aria-label="Who's cooking" placeholder="Who's cooking" />
              <div className="flex gap-2">
                <Button type="submit" className="min-h-9 px-3 text-sm">
                  Save
                </Button>
                <Button type="button" variant="quiet" className="min-h-9 px-3 text-sm" onClick={() => setEditingHead(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <>
              <DialogTitle className="board mt-1 text-3xl text-ink">{data?.title || recipe.title}</DialogTitle>
              <p className="mt-0.5 flex items-center gap-2 text-sm text-muted">
                {recipe.cook ? `As ${recipe.cook} makes it` : 'Nobody named as the cook'}
                <button type="button" onClick={() => setEditingHead(true)} className="inline-flex items-center gap-1 font-medium text-ice-deep hover:underline">
                  <Pencil size={13} /> Rename
                </button>
              </p>
            </>
          )}
        </div>
        <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-frost hover:text-ink" aria-label="Close">
          <X size={20} />
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-5 py-5">
        <ErrorNote message={error} />

        {!data && <Unfinished recipe={recipe} />}

        {data && (
          <>
            <div className="flex flex-wrap gap-2">
              {recipe.status === 'READY' && (
                <Button onClick={onCook}>
                  <ChefHat size={16} /> Cook step by step
                </Button>
              )}
              <Button variant="ghost" onClick={download} title="Save as a Cooklang file">
                <Download size={16} /> .cook file
              </Button>
              <Button variant="ghost" onClick={copy}>
                {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>

            <section>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">Ingredients</h3>
                <div className="flex items-center gap-1.5 text-sm">
                  <span className="text-muted">{base ? 'Serves' : 'Make'}</span>
                  <button
                    type="button"
                    aria-label="Fewer"
                    disabled={serves <= (base ? 1 : 0.5)}
                    onClick={() => setServes((n) => (base ? n - 1 : n === 1 ? 0.5 : n - 1))}
                    className="grid h-8 w-8 place-items-center rounded-full border border-line bg-card hover:border-ice disabled:opacity-40"
                  >
                    <Minus size={14} />
                  </button>
                  <span className="min-w-10 text-center font-semibold tabular-nums">{base ? serves : `×${serves === 0.5 ? '½' : serves}`}</span>
                  <button
                    type="button"
                    aria-label="More"
                    onClick={() => setServes((n) => (n === 0.5 ? 1 : n + 1))}
                    className="grid h-8 w-8 place-items-center rounded-full border border-line bg-card hover:border-ice"
                  >
                    <Plus size={14} />
                  </button>
                </div>
              </div>
              {factor !== 1 && <p className="reveal mt-1 text-xs text-muted">Amounts with a number are scaled. “Thoda sa” stays as said.</p>}
              <ul className="mt-3 divide-y divide-line rounded-2xl border border-line bg-card">
                {data.ingredients.map((ing, i) => (
                  <IngredientRow
                    key={`${i}-${ing.item}`}
                    item={ing.item}
                    amount={ing.amount}
                    shownAmount={scaleAmount(ing.amount, factor)}
                    vague={!!ing.vague}
                    who={recipe.cook}
                    onSave={(amount) => save(answerIngredient(data, i, amount))}
                    onRemove={() => save({ ...data, method: 'edited', ingredients: data.ingredients.filter((_, j) => j !== i) })}
                  />
                ))}
              </ul>
              <AddIngredient onAdd={(item, amount) => save({ ...data, method: 'edited', ingredients: [...data.ingredients, { item, amount: amount || undefined, vague: !amount || findVagueQuantities(amount).length > 0 }] })} />
            </section>

            {questions.length > 0 && (
              <section className="rounded-2xl border border-sodium/40 bg-sodium/10 p-4">
                <h3 className="font-semibold">
                  {openAsks(data)} {openAsks(data) === 1 ? 'thing' : 'things'} to ask {recipe.cook || 'the cook'}
                </h3>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                  {questions.map((q) => (
                    <li key={q}>{q}</li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted">Once you know, tap the amount above and type the answer in. The step updates too.</p>
                <a
                  className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-xl border border-line bg-card px-3 text-sm font-semibold hover:border-ice"
                  href={whatsappLink(data)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <MessageCircle size={15} /> Ask on WhatsApp
                </a>
              </section>
            )}

            <section>
              <h3 className="text-lg font-semibold">Steps</h3>
              <ol className="mt-3 space-y-3">
                {data.steps.map((s, i) => (
                  <StepRow
                    key={`${i}-${s.instruction.slice(0, 20)}`}
                    step={s}
                    onSave={(instruction) =>
                      save({ ...data, method: 'edited', steps: data.steps.map((x, j) => (j === i ? { ...x, instruction, askTheCook: findVagueQuantities(instruction) } : x)) })
                    }
                    onRemove={() => save({ ...data, method: 'edited', steps: renumber(data.steps.filter((_, j) => j !== i)) })}
                  />
                ))}
              </ol>
              <AddStep onAdd={(instruction) => save({ ...data, method: 'edited', steps: renumber([...data.steps, { order: 0, instruction, cues: [], askTheCook: findVagueQuantities(instruction) }]) })} />
            </section>
          </>
        )}

        {recipe.transcript && (
          <details className="rounded-2xl border border-line bg-card p-4 text-sm">
            <summary className="cursor-pointer font-medium">What was said</summary>
            <p className="mt-2 whitespace-pre-wrap text-muted">{recipe.transcript}</p>
          </details>
        )}

        <section className="border-t border-line pt-5">
          {confirmDelete ? (
            <div className="reveal flex flex-wrap items-center gap-2">
              <span className="text-sm">Delete this recipe for good?</span>
              <Button variant="danger" className="min-h-9 px-3 text-sm" onClick={remove}>
                Delete
              </Button>
              <Button variant="quiet" className="min-h-9 px-3 text-sm" onClick={() => setConfirmDelete(false)}>
                Keep
              </Button>
            </div>
          ) : (
            <button type="button" className="inline-flex items-center gap-1.5 text-sm text-stop hover:underline" onClick={() => setConfirmDelete(true)}>
              <Trash2 size={15} /> Delete recipe
            </button>
          )}
        </section>
      </div>
    </>
  );
}

function IngredientRow({
  item,
  amount,
  shownAmount,
  vague,
  who,
  onSave,
  onRemove,
}: {
  item: string;
  amount?: string;
  shownAmount?: string;
  vague: boolean;
  who?: string | null;
  onSave: (amount: string) => void;
  onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(vague ? '' : (amount ?? ''));
  if (editing) {
    return (
      <li className="reveal p-3">
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setEditing(false);
            onSave(value.trim());
          }}
        >
          <span className="w-full text-sm font-medium">
            {item}
            {vague && amount && <span className="font-normal text-muted">: {who || 'the cook'} said “{amount}”</span>}
          </span>
          <Input autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. 3 tbsp" className="min-w-0 flex-1" aria-label={`Amount of ${item}`} />
          <Button type="submit" className="min-h-10 px-3 text-sm">
            Save
          </Button>
          <Button type="button" variant="quiet" className="min-h-10 px-2 text-sm" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </form>
      </li>
    );
  }
  return (
    <li className="group flex items-center gap-3 px-3 py-2.5">
      <span className="min-w-0 flex-1 text-base">{item}</span>
      <button
        type="button"
        onClick={() => setEditing(true)}
        className={cx(
          'rounded-full px-2.5 py-1 text-sm transition-colors',
          vague ? 'bg-sodium/15 font-semibold text-sodium-ink hover:bg-sodium/25' : 'text-muted hover:bg-frost hover:text-ink',
        )}
        title={vague ? 'Type in the real amount' : 'Change the amount'}
      >
        {vague ? (amount ? `“${amount}”, answer` : 'how much?') : shownAmount}
      </button>
      <button type="button" onClick={onRemove} className="rounded p-1 text-muted opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100 hover:text-stop" aria-label={`Remove ${item}`}>
        <X size={15} />
      </button>
    </li>
  );
}

function AddIngredient({ onAdd }: { onAdd: (item: string, amount: string) => void }) {
  const [open, setOpen] = useState(false);
  const [item, setItem] = useState('');
  const [amount, setAmount] = useState('');
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-ice-deep hover:underline">
        <Plus size={15} /> Add an ingredient
      </button>
    );
  return (
    <form
      className="reveal mt-2 flex flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onAdd(item.trim(), amount.trim());
        setItem('');
        setAmount('');
        setOpen(false);
      }}
    >
      <Input autoFocus required value={item} onChange={(e) => setItem(e.target.value)} placeholder="Ingredient" className="min-w-0 flex-[2]" />
      <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount" className="min-w-0 flex-1" />
      <Button type="submit" className="min-h-10 px-3 text-sm">
        Add
      </Button>
    </form>
  );
}

function StepRow({ step, onSave, onRemove }: { step: StructuredRecipe['steps'][number]; onSave: (text: string) => void; onRemove: () => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(step.instruction);
  const timers = findTimers(step.instruction);
  return (
    <li className="group rounded-2xl border border-line bg-card p-3.5">
      <div className="flex gap-3">
        <span className="board grid h-8 w-8 shrink-0 place-items-center rounded-full bg-frost text-lg text-ice-deep">{step.order}</span>
        <div className="min-w-0 flex-1">
          {editing ? (
            <form
              className="reveal space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                setEditing(false);
                onSave(text.trim());
              }}
            >
              <TextArea autoFocus value={text} onChange={(e) => setText(e.target.value)} className="min-h-24" aria-label={`Step ${step.order}`} />
              <div className="flex gap-2">
                <Button type="submit" className="min-h-9 px-3 text-sm">
                  Save step
                </Button>
                <Button type="button" variant="quiet" className="min-h-9 px-3 text-sm" onClick={() => (setEditing(false), setText(step.instruction))}>
                  Cancel
                </Button>
                <Button type="button" variant="quiet" className="ml-auto min-h-9 px-3 text-sm text-stop" onClick={onRemove}>
                  <Trash2 size={14} /> Remove
                </Button>
              </div>
            </form>
          ) : (
            <>
              <p className="text-base leading-relaxed">{step.instruction}</p>
              {(step.cues.length > 0 || step.askTheCook.length > 0 || timers.length > 0) && (
                <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                  {timers.map((tm) => (
                    <span key={tm.label} className="inline-flex items-center gap-1 rounded-full bg-frost px-2.5 py-1 font-medium text-ice-deep">
                      <Timer size={12} /> {tm.label}
                    </span>
                  ))}
                  {step.cues.map((c) => (
                    <span key={c} className="rounded-full bg-go/10 px-2.5 py-1 text-go">
                      Look for: {c}
                    </span>
                  ))}
                  {step.askTheCook.map((q) => (
                    <span key={q} className="rounded-full bg-sodium/15 px-2.5 py-1 font-semibold text-sodium-ink">
                      Ask: “{q}”
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        {!editing && (
          <button type="button" onClick={() => setEditing(true)} className="self-start rounded-lg p-1.5 text-muted hover:bg-frost hover:text-ink" aria-label={`Edit step ${step.order}`}>
            <Pencil size={15} />
          </button>
        )}
      </div>
    </li>
  );
}

function AddStep({ onAdd }: { onAdd: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-ice-deep hover:underline">
        <Plus size={15} /> Add a step
      </button>
    );
  return (
    <form
      className="reveal mt-3 space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        onAdd(text.trim());
        setText('');
        setOpen(false);
      }}
    >
      <TextArea autoFocus required value={text} onChange={(e) => setText(e.target.value)} className="min-h-20" placeholder="Garnish with chopped almonds." />
      <Button type="submit" className="min-h-9 px-3 text-sm">
        Add step
      </Button>
    </form>
  );
}

/** A recipe still being written up, or one that failed: offer to type the words in. */
function Unfinished({ recipe }: { recipe: Recipe }) {
  const [words, setWords] = useState(recipe.transcript ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const working = recipe.status === 'TRANSCRIBING' || recipe.status === 'STRUCTURING' || recipe.status === 'UPLOADING';
  const submit = async () => {
    setBusy(true);
    setError(null);
    const res = await client.mutations.startRecipe({ recipeId: recipe.id, transcript: words });
    setBusy(false);
    if (res.errors) setError(errorText(res.errors));
  };
  return (
    <div className="space-y-3">
      <p className="text-base">
        {working ? 'Still being written up. It usually takes under a minute.' : (recipe.error ?? 'This one could not be written up.')}{' '}
        {working ? 'If it seems stuck, type or speak what was said instead:' : 'Type or speak what was said, and it will be written up from that:'}
      </p>
      <WordsBox value={words} onChange={setWords} />
      <ErrorNote message={error} />
      <Button onClick={submit} disabled={!words.trim() || busy}>
        {busy ? 'Sending…' : 'Write up the recipe'}
      </Button>
    </div>
  );
}
