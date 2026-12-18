import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { categorise, rankGrounds, type GroundAssessment } from '../../../shared/air';
import type { AirForecast } from '../../../shared/forecast';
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
          forecast: parseJson<AirForecast>(g.forecast),
        })),
      ),
    [grounds],
  );

  const refresh = async () => {
    setRefreshing(true);
    const { errors } = await client.queries.refreshAir();
    setRefreshing(false);
    setNote(errors ? errorText(errors) : null);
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
          {ranked.map(({ ground, assessment: a, hours, forecast }, i) => (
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
              {forecast && forecast.windows.length > 0 && (
                <div className="mt-3">
                  <p className="text-sm">
                    Best times to play:{' '}
                    {forecast.windows.map((w, n) => (
                      <span key={w.start}>
                        {n > 0 && ', '}
                        <strong>{windowLabel(w.start, w.end)}</strong>
                        <span className="text-muted"> (~{w.pm25})</span>
                      </span>
                    ))}
                  </p>
                  <ForecastStrip forecast={forecast} />
                </div>
              )}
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
      <p className="mt-8 text-xs text-muted">
        Forecasts: <a className="underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo.com</a>{' '}
        (CAMS model, CC BY 4.0), adjusted to nearby station readings when available. Stations: OpenAQ.
      </p>
    </>
  );
}

const istParts = (iso: string) => {
  const d = new Date(Date.parse(iso) + 5.5 * 3_600_000);
  return { h: d.getUTCHours(), day: d.getUTCDate() };
};
const todayIst = () => istParts(new Date().toISOString()).day;

const istClock = (iso: string) =>
  new Date(iso)
    .toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })
    .replace(':00', '')
    .toUpperCase();

function windowLabel(start: string, end: string) {
  const day = istParts(start).day === todayIst() ? 'today' : 'tomorrow';
  return `${istClock(start)}–${istClock(end)} ${day}`;
}

/** Next 24 hours as coloured bars; height and colour follow forecast PM2.5. */
function ForecastStrip({ forecast }: { forecast: AirForecast }) {
  const max = Math.max(...forecast.next24.map((h) => h.value), 1);
  return (
    <div className="mt-2">
      <div className="flex h-12 items-end gap-px" role="img" aria-label="PM2.5 forecast for the next 24 hours">
        {forecast.next24.map((h) => (
          <div
            key={h.at}
            title={`${istClock(h.at)}: ${h.value} µg/m³`}
            className="flex-1 rounded-t-sm"
            style={{ height: `${Math.max(8, (h.value / max) * 100)}%`, background: COLORS[categorise(h.value)] }}
          />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-muted">
        <span>now</span>
        <span>+12 h</span>
        <span>+24 h</span>
      </div>
    </div>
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
