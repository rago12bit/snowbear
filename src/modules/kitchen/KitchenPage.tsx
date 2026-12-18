import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { BookOpen, ChefHat, CircleHelp, FileText, Mic, Ruler, Search, Upload } from 'lucide-react';
import { findVagueQuantities, type StructuredRecipe } from '../../../shared/recipe';
import { MEASURES } from '../../../shared/kitchen';
import { client, errorText, parseJson, uploadRecording, type Model } from '../../lib/amplify';
import { Screen } from '../../lib/layout';
import type { PageProps } from '../../lib/nav';
import { Button, Card, Chip, Empty, ErrorNote, Field, Input, PageHeader, Signal, TextArea, cx } from '../../lib/ui';
import { STATUS, WordsBox, openAsks } from './parts';
import { CookMode } from './CookMode';
import { RecipeSheet } from './RecipeSheet';
import { fromCooklang } from './cooklang';

type Recipe = Model<'Recipe'>;

type Filter = 'all' | 'ready' | 'ask' | 'working';

export function KitchenPage(_: PageProps) {
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [cookId, setCookId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    const sub = client.models.Recipe.observeQuery().subscribe({ next: ({ items }) => setRecipes([...items]) });
    return () => sub.unsubscribe();
  }, []);

  const rows = useMemo(
    () =>
      [...recipes]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((r) => ({ r, data: parseJson<StructuredRecipe>(r.recipe) })),
    [recipes],
  );
  const counts = {
    all: rows.length,
    ready: rows.filter((x) => x.r.status === 'READY').length,
    ask: rows.filter((x) => x.data && openAsks(x.data) > 0).length,
    working: rows.filter((x) => x.r.status !== 'READY').length,
  };
  const q = query.trim().toLowerCase();
  const shown = rows.filter(({ r, data }) => {
    if (filter === 'ready' && r.status !== 'READY') return false;
    if (filter === 'ask' && !(data && openAsks(data) > 0)) return false;
    if (filter === 'working' && r.status === 'READY') return false;
    if (!q) return true;
    const hay = [data?.title ?? r.title, r.cook ?? '', ...(data?.ingredients.map((i) => i.item) ?? [])].join(' ').toLowerCase();
    return q.split(/\s+/).every((w) => hay.includes(w));
  });

  const open = recipes.find((r) => r.id === openId) ?? null;
  const cooking = recipes.find((r) => r.id === cookId) ?? null;
  const cookData = cooking && parseJson<StructuredRecipe>(cooking.recipe);

  return (
    <Screen>
      <PageHeader
        title="Andaaz Se"
        lede="Record someone cooking and talking you through it. Get steps a first-timer can follow, with the cues that matter and every “thoda sa” flagged so you know what to ask."
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-[200px] flex-1">
              <span className="sr-only">Search recipes</span>
              <Search size={17} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a dish, cook or ingredient" className="pl-9" />
            </label>
          </div>
          <div className="chip-row mt-3 flex gap-2 overflow-x-auto pb-1">
            {(
              [
                ['all', 'All'],
                ['ready', 'Ready to cook'],
                ['ask', 'Questions to ask'],
                ['working', 'Being written'],
              ] as const
            ).map(([k, label]) => (
              <Chip key={k} active={filter === k} onClick={() => setFilter(k)}>
                {label} <span className="tabular-nums opacity-70">{counts[k]}</span>
              </Chip>
            ))}
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {shown.length === 0 && (
              <div className="sm:col-span-2">
                <Empty>
                  {rows.length === 0
                    ? 'No recipes yet. Type or speak one on the right, or paste a Cooklang recipe.'
                    : 'Nothing matches. Try another word or filter.'}
                </Empty>
              </div>
            )}
            {shown.map(({ r, data }, i) => (
              <RecipeCard key={r.id} recipe={r} data={data} index={i} onOpen={() => setOpenId(r.id)} onCook={() => setCookId(r.id)} />
            ))}
          </div>
        </div>

        <div className="space-y-6">
          <AddRecipe onAdded={(id) => id && setOpenId(id)} />
          <Measures />
        </div>
      </div>

      <RecipeSheet recipe={open} onClose={() => setOpenId(null)} onCook={() => open && (setCookId(open.id), setOpenId(null))} />
      {cooking && cookData && <CookMode recipe={cookData} cook={cooking.cook} videoKey={cooking.videoKey} onClose={() => setCookId(null)} />}
    </Screen>
  );
}

function RecipeCard({ recipe, data, index, onOpen, onCook }: { recipe: Recipe; data: StructuredRecipe | null; index: number; onOpen: () => void; onCook: () => void }) {
  const status = STATUS[recipe.status ?? 'UPLOADING'];
  const asks = data ? openAsks(data) : 0;
  const stale = (recipe.status === 'TRANSCRIBING' || recipe.status === 'STRUCTURING') && Date.now() - Date.parse(recipe.updatedAt) > 10 * 60_000;
  const first = data?.ingredients.slice(0, 4).map((i) => i.item.replace(/\s*\(.*\)/, '').split(',')[0]);

  return (
    <article className="polar-card snowcap flex flex-col rounded-2xl border border-white bg-card shadow-[0_14px_34px_-22px_rgb(27_79_163/0.55)]" style={{ animationDelay: `${index * 50}ms` }}>
      <button type="button" onClick={onOpen} className="group flex-1 rounded-t-2xl p-4 text-left transition-colors hover:bg-frost/30">
        <div className="flex items-center gap-2 text-sm text-muted">
          <Signal tone={status.tone} size={8} pulse={status.tone === 'tight' && !stale} />
          <span className="truncate">
            {status.text}
            {recipe.cook ? `, ${recipe.cook}'s way` : ''}
          </span>
        </div>
        <h3 className="board mt-1.5 text-2xl text-ink group-hover:text-ice-deep">{data?.title || recipe.title}</h3>
        {first && first.length > 0 && <p className="mt-1 line-clamp-1 text-sm text-muted">{first.join(', ')}{data!.ingredients.length > 4 ? '…' : ''}</p>}
        {data && (
          <p className="mt-3 flex flex-wrap gap-1.5 text-xs">
            <span className="rounded-full bg-frost px-2.5 py-1 font-medium text-ink">{data.steps.length} steps</span>
            <span className="rounded-full bg-frost px-2.5 py-1 font-medium text-ink">{data.ingredients.length} ingredients</span>
            {asks > 0 && <span className="rounded-full bg-sodium/15 px-2.5 py-1 font-semibold text-sodium-ink">{asks} to ask</span>}
          </p>
        )}
        {recipe.status === 'FAILED' && <p className="mt-3 text-sm text-stop">{recipe.error ?? 'Something went wrong.'} Open it to type the words in instead.</p>}
        {stale && <p className="mt-3 text-sm text-muted">This is taking longer than usual. Open it to type the words in instead.</p>}
      </button>
      <div className="flex items-center gap-2 border-t border-line px-4 py-2.5">
        <button type="button" onClick={onOpen} className="inline-flex items-center gap-1.5 text-sm font-medium text-ice-deep hover:underline">
          <BookOpen size={15} /> Open
        </button>
        {recipe.status === 'READY' && data && (
          <Button onClick={onCook} className="ml-auto min-h-9 px-3 text-sm">
            <ChefHat size={15} /> Cook
          </Button>
        )}
      </div>
    </article>
  );
}

const COOKLANG_EXAMPLE = `---
title: Adrak wali chai
servings: 2
---
Boil @water{2%cups} with crushed @ginger{1%inch} for ~{2%minutes}.

Add @tea leaves{2%tsp} and @sugar{andaaz se}.

Pour in @milk{1%cup} and simmer ~{5%minutes} till it turns deep brown.`;

type Mode = 'words' | 'record' | 'cooklang';

function AddRecipe({ onAdded }: { onAdded: (id?: string) => void }) {
  const [mode, setMode] = useState<Mode>('words');
  const [title, setTitle] = useState('');
  const [cook, setCook] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [words, setWords] = useState('');
  const [cooklang, setCooklang] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const reset = () => {
    setTitle('');
    setCook('');
    setFile(null);
    setWords('');
    setCooklang('');
  };

  const submitWords = async () => {
    const created = await client.models.Recipe.create({ title, cook: cook || null, status: 'STRUCTURING', transcript: words });
    if (created.errors || !created.data) return setError(errorText(created.errors));
    const id = created.data.id;
    const started = await client.mutations.startRecipe({ recipeId: id, transcript: words });
    if (started.errors) {
      // Don't leave the card on "Writing it up" if the backend never got it.
      await client.models.Recipe.update({ id, status: 'FAILED', error: errorText(started.errors) });
      return setError(errorText(started.errors));
    }
    reset();
    setDone(`${title} is being written up. It appears on the left in a few seconds.`);
  };

  const submitRecording = async () => {
    if (!file) return;
    const created = await client.models.Recipe.create({ title, cook: cook || null, status: 'UPLOADING' });
    if (created.errors || !created.data) return setError(errorText(created.errors));
    const id = created.data.id;
    try {
      setProgress(0);
      const path = await uploadRecording(id, file, setProgress);
      await client.models.Recipe.update({ id, videoKey: path });
      // The backend marks the recipe FAILED itself if transcription can't start.
      const started = await client.mutations.startRecipe({ recipeId: id });
      if (started.errors) return setError(errorText(started.errors));
      reset();
      setDone('Uploaded. It is being listened to now.');
    } catch (err) {
      await client.models.Recipe.update({ id, status: 'FAILED', error: `Upload failed: ${String(err)}` });
      setError(String(err));
    } finally {
      setProgress(null);
    }
  };

  const submitCooklang = async () => {
    let recipe: StructuredRecipe;
    try {
      recipe = fromCooklang(cooklang, title);
    } catch (err) {
      return setError(`That doesn't read as Cooklang: ${err instanceof Error ? err.message : String(err)}`);
    }
    const name = title || recipe.title;
    const created = await client.models.Recipe.create({ title: name, cook: cook || null, status: 'READY', recipe: JSON.stringify({ ...recipe, title: name }), transcript: cooklang });
    if (created.errors || !created.data) return setError(errorText(created.errors));
    reset();
    onAdded(created.data.id);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      await (mode === 'words' ? submitWords() : mode === 'record' ? submitRecording() : submitCooklang());
    } finally {
      setBusy(false);
    }
  };

  const ready = mode === 'words' ? !!words.trim() && !!title.trim() : mode === 'record' ? !!file && !!title.trim() : !!cooklang.trim();
  const vague = mode === 'words' ? findVagueQuantities(words) : [];

  return (
    <Card className="snowcap">
      <h2 className="board text-2xl">Add a recipe</h2>
      <div className="mt-3 grid grid-cols-3 gap-0.5 rounded-xl border border-line bg-paper p-0.5 text-sm" role="tablist">
        {(
          [
            ['words', 'Speak', Mic],
            ['record', 'Upload', Upload],
            ['cooklang', 'Cooklang', FileText],
          ] as const
        ).map(([m, label, Icon]) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => (setMode(m), setError(null), setDone(null))}
            className={cx('flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 transition-colors duration-200', mode === m ? 'btn-ice font-semibold text-white' : 'text-muted hover:bg-white hover:text-ink')}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>
      <form onSubmit={submit} className="mt-4 space-y-3">
        <Field label={mode === 'cooklang' ? 'Dish (optional, else from the file)' : 'Dish'}>
          <Input required={mode !== 'cooklang'} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Gajar ka halwa" />
        </Field>
        <Field label="Who's cooking (optional)">
          <Input value={cook} onChange={(e) => setCook(e.target.value)} placeholder="Dadi" />
        </Field>
        {mode === 'record' && (
          <Field label="Video or audio" hint="MP4, M4A, MP3, WAV or WebM. Hindi, English or both.">
            <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-fog/70 bg-white px-3 py-3 hover:border-ice">
              <Upload size={18} className="shrink-0 text-ice" />
              <span className="min-w-0 truncate text-sm">{file ? file.name : 'Choose a file'}</span>
              <input type="file" accept=".mp4,.m4a,.mp3,.wav,.webm,video/mp4,audio/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="sr-only" />
            </label>
          </Field>
        )}
        {mode === 'words' && (
          <>
            <WordsBox value={words} onChange={setWords} example />
            {vague.length > 0 && (
              <p className="reveal text-xs text-sodium-ink">
                Heard {vague.map((v) => `“${v}”`).join(', ')}. These get flagged so you can ask later.
              </p>
            )}
          </>
        )}
        {mode === 'cooklang' && (
          <div className="space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="font-medium">Cooklang text</span>
              {!cooklang && (
                <button type="button" className="text-xs font-medium text-ice-deep hover:underline" onClick={() => setCooklang(COOKLANG_EXAMPLE)}>
                  Fill in an example
                </button>
              )}
            </div>
            <TextArea value={cooklang} onChange={(e) => setCooklang(e.target.value)} className="min-h-40 font-mono text-sm" placeholder="Add @ghee{2%tbsp} and stir for ~{5%minutes}." />
            <p className="text-xs text-muted">
              An open plain-text recipe format:{' '}
              <a className="underline" href="https://cooklang.org/docs/spec/" target="_blank" rel="noreferrer">
                cooklang.org
              </a>
              . Ingredients are marked @like{'{this}'}, timers ~{'{5%minutes}'}.
            </p>
          </div>
        )}
        <ErrorNote message={error} />
        {done && <p className="reveal rounded-xl bg-go/10 px-3 py-2 text-sm text-go">{done}</p>}
        <Button type="submit" disabled={!ready || busy} className="w-full">
          {progress !== null ? `Uploading ${progress}%` : busy ? 'Sending…' : mode === 'record' ? 'Upload and transcribe' : mode === 'cooklang' ? 'Add recipe' : 'Write up the recipe'}
        </Button>
      </form>
    </Card>
  );
}

function Measures() {
  return (
    <Card>
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <Ruler size={18} className="text-ice" /> Home measures, roughly
      </h2>
      <p className="mt-1 text-sm text-muted">What the usual words come to. Every kitchen’s katori differs, so ask when it matters.</p>
      <dl className="mt-3 divide-y divide-line text-sm">
        {MEASURES.map((m) => (
          <div key={m.name} className="flex items-baseline justify-between gap-3 py-2">
            <dt className="font-medium">{m.name}</dt>
            <dd className="text-right text-muted">{m.about}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 flex items-start gap-1.5 text-xs text-muted">
        <CircleHelp size={14} className="mt-0.5 shrink-0" /> “Thoda sa” and “andaaz se” have no fixed amount. Those are the ones to ask about.
      </p>
    </Card>
  );
}
