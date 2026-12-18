import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { rankGrounds, type GroundAssessment } from '../../../shared/air';
import { client, errorText, parseJson, type Model } from '../../lib/amplify';
import { MapView } from '../../lib/MapView';
import type { PageProps } from '../../lib/nav';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, PageHeader, ago } from '../../lib/ui';

type Ground = Model<'Ground'>;

const COLORS: Record<string, string> = {
  Good: '#2f6b4f',
  Satisfactory: '#6f9a3a',
  Moderate: '#d99a1e',
  Poor: '#d9731e',
  'Very poor': '#c2562f',
  Severe: '#7a1f1f',
  unknown: '#8a9bb0',
};

const hourLabel = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;

export function AirPage(_: PageProps) {
  const [grounds, setGrounds] = useState<Ground[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const sub = client.models.Ground.observeQuery().subscribe({ next: ({ items }) => setGrounds([...items]) });
    return () => sub.unsubscribe();
  }, []);

  const ranked = useMemo(
    () =>
      rankGrounds(
        grounds.map((g) => ({
          ground: g,
          assessment: parseJson<GroundAssessment>(g.latest) ?? {
            pm25: null,
            category: 'unknown' as const,
            confidence: 'low' as const,
            nearestKm: null,
            freshestAgeMin: null,
            stationsUsed: 0,
            note: 'Waiting for the first reading.',
          },
          hours: parseJson<{ hour: number; pm25: number }[]>(g.cleanestHours) ?? [],
        })),
      ),
    [grounds],
  );

  const refresh = async () => {
    setRefreshing(true);
    const { data } = await client.queries.refreshAir();
    setRefreshing(false);
    setNote(data === false ? 'Air data source is not configured yet (OPENAQ_API_KEY).' : null);
  };

  return (
    <>
      <PageHeader
        title="Clear Air"
        lede="Pick where and when to play during a smog spell. Each spot is scored from nearby stations, weighted by how close and how recent they are."
        action={
          <Button variant="ghost" onClick={refresh} disabled={refreshing || grounds.length === 0}>
            {refreshing ? 'Refreshing…' : 'Refresh readings'}
          </Button>
        }
      />
      <ErrorNote message={note} />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          {ranked.length === 0 && <Empty>Add a ground or two to compare.</Empty>}
          {ranked.map(({ ground, assessment: a, hours }, i) => (
            <Card key={ground.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-display text-lg">
                    {i === 0 && a.pm25 !== null && <span className="mr-2 text-pine">Best pick ·</span>}
                    {ground.name}
                  </h3>
                  <p className="text-sm text-muted">Updated {ago(ground.latestAt)}</p>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-semibold" style={{ color: COLORS[a.category] }}>
                    {a.pm25 ?? '—'}
                    <span className="ml-1 text-xs font-normal text-muted">PM2.5</span>
                  </div>
                  <Badge tone={a.confidence === 'high' ? 'safe' : a.confidence === 'medium' ? 'tight' : 'muted'}>
                    {a.category === 'unknown' ? 'No data' : a.category} · {a.confidence} confidence
                  </Badge>
                </div>
              </div>
              <p className="mt-3 text-sm">{a.note}</p>
              {hours.length > 0 && (
                <p className="mt-2 text-sm">
                  Usually cleanest around{' '}
                  <strong>{hours.map((h) => hourLabel(h.hour)).join(', ')}</strong> (last 3 days).
                </p>
              )}
            </Card>
          ))}
        </div>
        <NewGround
          pins={ranked.map(({ ground, assessment }) => ({
            id: ground.id,
            lat: ground.lat,
            lon: ground.lon,
            label: `${ground.name}: ${assessment.pm25 ?? '—'}`,
            color: COLORS[assessment.category],
          }))}
        />
      </div>
    </>
  );
}

function NewGround({ pins }: { pins: Parameters<typeof MapView>[0]['pins'] }) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<{ lat: number; lon: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!picked) return setError('Click the map to place the ground.');
    const { errors } = await client.models.Ground.create({ name, lat: picked.lat, lon: picked.lon });
    setError(errors ? errorText(errors) : null);
    if (!errors) {
      setName('');
      setPicked(null);
      void client.queries.refreshAir();
    }
  };

  return (
    <Card className="h-fit space-y-3">
      <h2 className="font-display text-lg">Add a ground</h2>
      <MapView pins={pins} picked={picked} onPick={setPicked} height={260} />
      <form onSubmit={submit} className="space-y-3">
        <Field label="Name" hint={picked ? `${picked.lat.toFixed(4)}, ${picked.lon.toFixed(4)}` : 'Click the map to place it'}>
          <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="College ground" />
        </Field>
        <ErrorNote message={error} />
        <Button type="submit" className="w-full">
          Add ground
        </Button>
      </form>
    </Card>
  );
}
