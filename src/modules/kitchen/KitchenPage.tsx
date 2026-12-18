import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChefHat } from 'lucide-react';
import type { StructuredRecipe } from '../../../shared/recipe';
import { client, errorText, parseJson, uploadRecording, type Model } from '../../lib/amplify';
import { dictationSupported, useDictation } from '../../lib/dictation';
import { Screen } from '../../lib/layout';
import type { PageProps } from '../../lib/nav';
import { Button, Card, Empty, ErrorNote, Field, Input, PageHeader, Select, Signal, TextArea, cx, type Tone } from '../../lib/ui';
import { CookMode } from './CookMode';

type Recipe = Model<'Recipe'>;

const STATUS: Record<string, { text: string; tone: Tone }> = {
  UPLOADING: { text: 'Uploading', tone: 'neutral' },
  TRANSCRIBING: { text: 'Listening to the recording', tone: 'tight' },
  STRUCTURING: { text: 'Writing it up', tone: 'tight' },
  READY: { text: 'Ready to cook', tone: 'safe' },
  FAILED: { text: 'Could not finish', tone: 'missed' },
};

export function KitchenPage(_: PageProps) {
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [cooking, setCooking] = useState<Recipe | null>(null);

  useEffect(() => {
    const sub = client.models.Recipe.observeQuery().subscribe({ next: ({ items }) => setRecipes([...items]) });
    return () => sub.unsubscribe();
  }, []);

  const sorted = [...recipes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const cookData = cooking && parseJson<StructuredRecipe>(cooking.recipe);

  return (
    <Screen>
      <PageHeader
        title="Kitchen"
        lede="Record someone cooking and talking you through it. Get steps a first-timer can follow, with the cues that matter and every “thoda sa” flagged so you know what to ask."
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-3">
          {sorted.length === 0 && <Empty>No recipes yet. Upload a cooking video, or type or speak one, to start.</Empty>}
          {sorted.map((r) => (
            <RecipeCard key={r.id} recipe={r} onCook={() => setCooking(r)} />
          ))}
        </div>
        <AddRecipe />
      </div>
      {cooking && cookData && <CookMode recipe={cookData} cook={cooking.cook} videoKey={cooking.videoKey} onClose={() => setCooking(null)} />}
    </Screen>
  );
}

function RecipeCard({ recipe, onCook }: { recipe: Recipe; onCook: () => void }) {
  const status = STATUS[recipe.status ?? 'UPLOADING'];
  const data = parseJson<StructuredRecipe>(recipe.recipe);
  const asks = data ? data.ingredients.filter((i) => i.vague).length + data.steps.reduce((n, s) => n + s.askTheCook.length, 0) : 0;
  const stale =
    (recipe.status === 'TRANSCRIBING' || recipe.status === 'STRUCTURING') && Date.now() - Date.parse(recipe.updatedAt) > 10 * 60_000;

  return (
    <article className="rounded-2xl border border-line bg-card p-4">
      <div className="flex items-start gap-3">
        <span className="mt-2">
          <Signal tone={status.tone} size={9} pulse={status.tone === 'tight' && !stale} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="board text-[26px]">{data?.title || recipe.title}</h3>
          <p className="mt-1 text-sm text-muted">
            {status.text}
            {recipe.cook ? `, as ${recipe.cook} makes it` : ''}
          </p>
          {data && (
            <p className="mt-2 text-sm">
              {data.steps.length} steps, {data.ingredients.length} ingredients
              {asks > 0 && <span className="font-semibold text-sodium-ink">, {asks} things to ask</span>}
              {data.method === 'rules' && <span className="text-muted">. Written up without AI</span>}
            </p>
          )}
        </div>
        {recipe.status === 'READY' && data && (
          <Button onClick={onCook} className="shrink-0">
            <ChefHat size={16} /> Cook
          </Button>
        )}
      </div>
      {recipe.status === 'FAILED' && (
        <div className="mt-3">
          <ErrorNote message={recipe.error} />
          <RetryWithWords recipeId={recipe.id} />
        </div>
      )}
      {stale && (
        <div className="mt-3">
          <p className="text-sm text-muted">This is taking longer than usual.</p>
          <RetryWithWords recipeId={recipe.id} />
        </div>
      )}
      {recipe.transcript && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-muted">What was said</summary>
          <p className="mt-2 whitespace-pre-wrap">{recipe.transcript}</p>
        </details>
      )}
    </article>
  );
}

const LANGS = [
  { code: 'hi-IN', label: 'Hindi' },
  { code: 'en-IN', label: 'English (India)' },
];

/** A text box for what the cook said, with optional live dictation. */
function WordsBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [lang, setLang] = useState('hi-IN');
  const latest = useRef(value);
  latest.current = value;
  const dictation = useDictation((text) => {
    const cur = latest.current;
    onChange(cur && !/\s$/.test(cur) ? `${cur} ${text}` : cur + text);
  });

  return (
    <div className="space-y-2 text-sm">
      <span className="block font-medium">What the cook says</span>
      <TextArea
        value={value + (dictation.interim ? ` ${dictation.interim}` : '')}
        onChange={(e) => onChange(e.target.value)}
        readOnly={dictation.listening}
        placeholder="Pehle gajar ghis lo. Phir ghee garam karo aur gajar bhuno jab tak naram na ho jaye. Cheeni andaaz se..."
      />
      {dictationSupported ? (
        <div className="flex items-center gap-2">
          <Select value={lang} onChange={(e) => setLang(e.target.value)} disabled={dictation.listening} className="w-auto">
            {LANGS.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </Select>
          <Button
            type="button"
            variant={dictation.listening ? 'danger' : 'ghost'}
            onClick={() => (dictation.listening ? dictation.stop() : dictation.start(lang))}
          >
            {dictation.listening ? 'Stop dictating' : 'Dictate'}
          </Button>
          {dictation.listening && <span className="text-xs text-stop">Listening…</span>}
        </div>
      ) : (
        <span className="block text-xs text-muted">Type or paste it. Dictation works in Chrome, Edge and Safari.</span>
      )}
      <ErrorNote message={dictation.error} />
    </div>
  );
}

/** For a recipe whose recording couldn't be transcribed: supply the words instead. */
function RetryWithWords({ recipeId }: { recipeId: string }) {
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <button className="mt-2 text-sm underline" onClick={() => setOpen(true)}>
        Type or speak what was said instead
      </button>
    );
  }
  const submit = async () => {
    setBusy(true);
    setError(null);
    const res = await client.mutations.startRecipe({ recipeId, transcript: words });
    setBusy(false);
    if (res.errors) setError(errorText(res.errors));
  };
  return (
    <div className="mt-3 space-y-2">
      <WordsBox value={words} onChange={setWords} />
      <ErrorNote message={error} />
      <Button onClick={submit} disabled={!words.trim() || busy}>
        {busy ? 'Sending…' : 'Write up the recipe'}
      </Button>
    </div>
  );
}

function AddRecipe() {
  const [mode, setMode] = useState<'record' | 'words'>('record');
  const [title, setTitle] = useState('');
  const [cook, setCook] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [words, setWords] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setTitle('');
    setCook('');
    setFile(null);
    setWords('');
  };

  const submitWords = async () => {
    const created = await client.models.Recipe.create({ title, cook: cook || null, status: 'STRUCTURING' });
    if (created.errors || !created.data) return setError(errorText(created.errors));
    const id = created.data.id;
    const started = await client.mutations.startRecipe({ recipeId: id, transcript: words });
    if (started.errors) {
      // Don't leave the card on "Writing it up" if the backend never got it.
      await client.models.Recipe.update({ id, status: 'FAILED', error: errorText(started.errors) });
      return setError(errorText(started.errors));
    }
    reset();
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
    } catch (err) {
      await client.models.Recipe.update({ id, status: 'FAILED', error: `Upload failed: ${String(err)}` });
      setError(String(err));
    } finally {
      setProgress(null);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await (mode === 'words' ? submitWords() : submitRecording());
    } finally {
      setBusy(false);
    }
  };

  const ready = mode === 'words' ? !!words.trim() : !!file;

  return (
    <Card className="h-fit">
      <h2 className="board text-lg">Add a recipe</h2>
      <div className="mt-3 grid grid-cols-2 rounded-lg border border-line p-0.5 text-sm" role="tablist">
        {(
          [
            ['record', 'Upload a recording'],
            ['words', 'Type or speak it'],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            className={cx('rounded-md px-2 py-1.5', mode === m ? 'bg-ink text-white' : 'text-muted hover:text-ink')}
          >
            {label}
          </button>
        ))}
      </div>
      <form onSubmit={submit} className="mt-3 space-y-3">
        <Field label="Dish">
          <Input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Gajar ka halwa" />
        </Field>
        <Field label="Who's cooking (optional)">
          <Input value={cook} onChange={(e) => setCook(e.target.value)} placeholder="Dadi" />
        </Field>
        {mode === 'record' ? (
          <Field label="Video or audio" hint="MP4, M4A, MP3, WAV or WebM. Hindi, English or both.">
            <input
              type="file"
              accept=".mp4,.m4a,.mp3,.wav,.webm,video/mp4,audio/*"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-sm"
            />
          </Field>
        ) : (
          <WordsBox value={words} onChange={setWords} />
        )}
        <ErrorNote message={error} />
        <Button type="submit" disabled={!ready || busy} className="w-full">
          {progress !== null
            ? `Uploading ${progress}%`
            : busy
              ? 'Sending…'
              : mode === 'record'
                ? 'Upload and transcribe'
                : 'Write up the recipe'}
        </Button>
      </form>
    </Card>
  );
}
