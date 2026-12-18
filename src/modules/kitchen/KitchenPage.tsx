import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { StructuredRecipe } from '../../../shared/recipe';
import { client, errorText, mediaUrl, parseJson, uploadRecording, type Model } from '../../lib/amplify';
import type { PageProps } from '../../lib/nav';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, PageHeader, cx } from '../../lib/ui';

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
          {sorted.length === 0 && <Empty>No recipes yet. Upload a cooking video to start.</Empty>}
          {sorted.map((r) => (
            <RecipeCard key={r.id} recipe={r} open={openId === r.id} onToggle={() => setOpenId(openId === r.id ? null : r.id)} />
          ))}
        </div>
        <UploadForm />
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
      {recipe.status === 'FAILED' && <ErrorNote message={recipe.error} />}
      {(recipe.status === 'TRANSCRIBING' || recipe.status === 'STRUCTURING') &&
        Date.now() - Date.parse(recipe.updatedAt) > 10 * 60_000 && (
          <p className="mt-2 text-sm text-muted">This is taking longer than usual. Something may have gone wrong.</p>
        )}
      {open && (
        <div className="mt-4 space-y-5">
          {src && <video ref={video} src={src} controls className="w-full rounded-lg bg-ink" />}
          {data ? (
            <>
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
            </>
          ) : (
            <p className="text-sm text-muted">The recipe appears here once it is ready.</p>
          )}
        </div>
      )}
    </Card>
  );
}

function UploadForm() {
  const [title, setTitle] = useState('');
  const [cook, setCook] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setError(null);
    const created = await client.models.Recipe.create({ title, cook: cook || null, status: 'UPLOADING' });
    if (created.errors || !created.data) return setError(errorText(created.errors));
    const id = created.data.id;

    try {
      setProgress(0);
      const path = await uploadRecording(id, file, setProgress);
      await client.models.Recipe.update({ id, videoKey: path });
      // The backend marks the recipe FAILED itself if transcription can't start.
      const started = await client.mutations.startRecipe({ recipeId: id });
      if (started.errors) {
        setError(errorText(started.errors));
        return;
      }
      setTitle('');
      setCook('');
      setFile(null);
    } catch (err) {
      await client.models.Recipe.update({ id, status: 'FAILED', error: `Upload failed: ${String(err)}` });
      setError(String(err));
    } finally {
      setProgress(null);
    }
  };

  return (
    <Card className="h-fit">
      <h2 className="font-display text-lg">Add a recipe</h2>
      <form onSubmit={submit} className="mt-3 space-y-3">
        <Field label="Dish">
          <Input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Gajar ka halwa" />
        </Field>
        <Field label="Who's cooking (optional)">
          <Input value={cook} onChange={(e) => setCook(e.target.value)} placeholder="Dadi" />
        </Field>
        <Field label="Video or audio" hint="MP4, M4A, MP3, WAV or WebM. Hindi, English or both.">
          <input
            required
            type="file"
            accept=".mp4,.m4a,.mp3,.wav,.webm,video/mp4,audio/*"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full text-sm"
          />
        </Field>
        <ErrorNote message={error} />
        <Button type="submit" disabled={!file || progress !== null} className={cx('w-full')}>
          {progress !== null ? `Uploading ${progress}%` : 'Upload and transcribe'}
        </Button>
      </form>
    </Card>
  );
}
