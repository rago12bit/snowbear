import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { StructuredRecipe } from '../../../shared/recipe';
import { client, errorText, mediaUrl, parseJson, uploadRecording, type Model } from '../../lib/amplify';
import { dictationSupported, useDictation } from '../../lib/dictation';
import type { PageProps } from '../../lib/nav';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, PageHeader, Select, TextArea, cx } from '../../lib/ui';

type Recipe = Model<'Recipe'>;

const STATUS: Record<string, { text: string; tone: 'muted' | 'tight' | 'safe' | 'missed' }> = {
  UPLOADING: { text: 'Uploading', tone: 'muted' },
  TRANSCRIBING: { text: 'Listening', tone: 'tight' },
  STRUCTURING: { text: 'Writing it up', tone: 'tight' },
  READY: { text: 'Ready', tone: 'safe' },
  FAILED: { text: 'Failed', tone: 'missed' },
};

export function KitchenPage(_: PageProps) {
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    const sub = client.models.Recipe.observeQuery().subscribe({ next: ({ items }) => setRecipes([...items]) });
    return () => sub.unsubscribe();
  }, []);

  const sorted = [...recipes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <>
      <PageHeader
        title="Kitchen"
        lede="Record someone cooking and talking you through it. Get back steps a first-timer can follow, with the cues that matter and the 'thoda sa' moments flagged so you know what to ask."
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          {sorted.length === 0 && <Empty>No recipes yet. Upload a cooking video, or type or speak one, to start.</Empty>}
          {sorted.map((r) => (
            <RecipeCard key={r.id} recipe={r} open={openId === r.id} onToggle={() => setOpenId(openId === r.id ? null : r.id)} />
          ))}
        </div>
        <AddRecipe />
      </div>
    </>
  );
}

function RecipeCard({ recipe, open, onToggle }: { recipe: Recipe; open: boolean; onToggle: () => void }) {
  const status = STATUS[recipe.status ?? 'UPLOADING'];
  const data = parseJson<StructuredRecipe>(recipe.recipe);
  const video = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !recipe.videoKey || src) return;
    mediaUrl(recipe.videoKey).then(setSrc);
  }, [open, recipe.videoKey, src]);

  const seek = (sec?: number) => {
    if (sec == null || !video.current) return;
    video.current.currentTime = sec;
    void video.current.play();
  };

  return (
    <Card>
      <button className="flex w-full items-start justify-between gap-2 text-left" onClick={onToggle}>
        <div>
          <h3 className="font-display text-lg">{data?.title || recipe.title}</h3>
          {recipe.cook && <p className="text-sm text-muted">as cooked by {recipe.cook}</p>}
        </div>
        <Badge tone={status.tone}>{status.text}</Badge>
      </button>
      {recipe.status === 'FAILED' && (
        <>
          <ErrorNote message={recipe.error} />
          <RetryWithWords recipeId={recipe.id} />
        </>
      )}
      {(recipe.status === 'TRANSCRIBING' || recipe.status === 'STRUCTURING') &&
        Date.now() - Date.parse(recipe.updatedAt) > 10 * 60_000 && (
          <>
            <p className="mt-2 text-sm text-muted">This is taking longer than usual. Something may have gone wrong.</p>
            <RetryWithWords recipeId={recipe.id} />
          </>
        )}
      {open && (
        <div className="mt-4 space-y-5">
          {src && <video ref={video} src={src} controls className="w-full rounded-lg bg-ink" />}
          {data ? (
            <>
              {data.method === 'rules' && (
                <p className="rounded-lg bg-paper px-3 py-2 text-xs text-muted">
                  Written up with simple rules because the AI model isn't available right now. Steps keep the
                  cook's own words; ingredients and cues are picked out automatically.
                </p>
              )}
              <section>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Ingredients</h4>
                <ul className="grid gap-1 sm:grid-cols-2">
                  {data.ingredients.map((i, n) => (
                    <li key={n} className="text-sm">
                      {i.item}
                      {i.amount ? <span className="text-muted"> · {i.amount}</span> : null}
                      {i.vague && <span className="ml-2"><Badge tone="tight">ask how much</Badge></span>}
                    </li>
                  ))}
                </ul>
              </section>
              <section>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Steps</h4>
                <ol className="space-y-3">
                  {data.steps.map((s) => (
                    <li key={s.order} className="flex gap-3">
                      <span className="font-display text-xl text-fog">{s.order}</span>
                      <div className="flex-1">
                        <p>{s.instruction}</p>
                        {s.cues.length > 0 && (
                          <p className="mt-1 text-sm text-pine">Look for: {s.cues.join('; ')}</p>
                        )}
                        {s.askTheCook.length > 0 && (
                          <p className="mt-1 flex flex-wrap gap-1 text-sm">
                            {s.askTheCook.map((q) => (
                              <Badge key={q} tone="tight">ask: “{q}”</Badge>
                            ))}
                          </p>
                        )}
                        {s.startSec != null && src && (
                          <button className="mt-1 text-xs underline" onClick={() => seek(s.startSec)}>
                            Watch this step
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
              {recipe.transcript && (
                <details className="text-sm">
                  <summary className="cursor-pointer text-muted">What was said</summary>
                  <p className="mt-2 whitespace-pre-wrap">{recipe.transcript}</p>
                </details>
              )}
            </>
          ) : (
            <p className="text-sm text-muted">The recipe appears here once it is ready.</p>
          )}
        </div>
      )}
    </Card>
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
          {dictation.listening && <span className="text-xs text-ember">Listening…</span>}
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
      <h2 className="font-display text-lg">Add a recipe</h2>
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
