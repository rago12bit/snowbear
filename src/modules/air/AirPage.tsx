import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { LocateFixed, MapPin, Plus, RefreshCw, X } from 'lucide-react';
import { categorise, rankGrounds, type GroundAssessment } from '../../../shared/air';
import type { AirForecast } from '../../../shared/forecast';
import { client, errorText, parseJson, type Model } from '../../lib/amplify';
import { Headline, MapSheet } from '../../lib/layout';
import { MapView, type Pin } from '../../lib/MapView';
import type { PageProps } from '../../lib/nav';
import { Board, Button, Empty, ErrorNote, Field, Input, ago, cx } from '../../lib/ui';
import { BAND_COLOR, airVerdict, istClock, windowLabel } from './bands';

type Ground = Model<'Ground'>;
type Ranked = { ground: Ground; assessment: GroundAssessment; forecast: AirForecast | null };

const EMPTY: GroundAssessment = {
  pm25: null,
  category: 'unknown',
  confidence: 'low',
  nearestKm: null,
  freshestAgeMin: null,
  stationsUsed: 0,
  note: 'Waiting for the first reading.',
};

export function AirPage(_: PageProps) {
  const [grounds, setGrounds] = useState<Ground[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<{ lat: number; lon: number } | null>(null);

  useEffect(() => {
    const sub = client.models.Ground.observeQuery().subscribe({ next: ({ items }) => setGrounds([...items]) });
    return () => sub.unsubscribe();
  }, []);

  const ranked: Ranked[] = useMemo(
    () =>
      rankGrounds(
        grounds.map((g) => ({
          ground: g,
          assessment: parseJson<GroundAssessment>(g.latest) ?? EMPTY,
          forecast: parseJson<AirForecast>(g.forecast),
        })),
      ),
    [grounds],
  );

  const pins: Pin[] = ranked.map(({ ground, assessment }, i) => ({
    id: ground.id,
    lat: ground.lat,
    lon: ground.lon,
    label: `${ground.name}: ${assessment.pm25 ?? 'no reading'}`,
    color: BAND_COLOR[assessment.category],
    radius: i === 0 ? 11 : 8,
    glow: i === 0 && assessment.pm25 !== null,
  }));

  const refresh = async () => {
    setRefreshing(true);
    const { errors } = await client.queries.refreshAir();
    setRefreshing(false);
    setNote(errors ? errorText(errors) : null);
  };

  const best = ranked[0];
  const v = best ? airVerdict(best.assessment, best.forecast) : null;

  return (
    <MapSheet
      map={(pad) => (
        <MapView fill fit={!adding} pins={pins} picked={picked} onPick={adding ? setPicked : undefined} padBottom={pad} zoom={11} />
      )}
      overlay={
        <Headline tone={v ? (v.tone === 'safe' ? 'go' : v.tone === 'missed' ? 'stop' : 'sodium') : undefined}>
          {adding ? (
            'Tap the map where the ground is.'
          ) : best && v ? (
            <>
              {v.title} <span className="text-muted">at {best.ground.name}</span>
            </>
          ) : (
            'Add the grounds you play at.'
          )}
        </Headline>
      }
    >
      <div className="flex items-center justify-between gap-3">
        <h1 className="board text-3xl">Clear Air</h1>
        <Button variant="ghost" onClick={refresh} disabled={refreshing || grounds.length === 0}>
          <RefreshCw size={16} className={cx(refreshing && 'animate-spin')} />
          {refreshing ? 'Refreshing' : 'Refresh'}
        </Button>
      </div>
      <p className="mt-1.5 text-[15px] text-muted">Where and when to play through a smog spell.</p>
      <ErrorNote message={note} />

      {best && v && (
        <div className="mt-5">
          <p className="mb-2 text-sm text-muted">Best pick: {best.ground.name}</p>
          <Board tone={v.tone} sub={v.sub}>
            {v.title}
          </Board>
        </div>
      )}

      <div className="mt-6 space-y-3">
        {ranked.length === 0 && !adding && <Empty>No grounds yet. Add the places you play.</Empty>}
        {ranked.map((r, i) => (
          <GroundCard key={r.ground.id} r={r} best={i === 0} />
        ))}
      </div>

      <div className="mt-5">
        {adding ? (
          <NewGround
            picked={picked}
            setPicked={setPicked}
            onDone={() => {
              setAdding(false);
              setPicked(null);
            }}
          />
        ) : (
          <Button variant="ghost" className="w-full" onClick={() => setAdding(true)}>
            <Plus size={16} /> Add a ground
          </Button>
        )}
      </div>

      <p className="mt-8 text-xs text-muted">
        Forecasts from{' '}
        <a className="underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Open-Meteo.com
        </a>{' '}
        (CAMS model, CC BY 4.0), corrected to nearby OpenAQ stations when they are close and fresh. Bands follow India's National AQI for
        PM2.5.
      </p>
    </MapSheet>
  );
}

function sourceLine(a: GroundAssessment, f: AirForecast | null) {
  if (a.stationsUsed > 0 && a.nearestKm !== null) {
    return `${a.stationsUsed} station${a.stationsUsed > 1 ? 's' : ''}, nearest ${a.nearestKm.toFixed(1)} km, ${a.freshestAgeMin} min old`;
  }
  if (a.pm25 !== null) return f ? 'Forecast model estimate; no station close enough' : a.note;
  return a.note;
}

function GroundCard({ r, best }: { r: Ranked; best: boolean }) {
  const { ground, assessment: a, forecast: f } = r;
  const color = BAND_COLOR[a.category];
  return (
    <article className={cx('overflow-hidden rounded-2xl border bg-card', best ? 'border-ink/30' : 'border-line')}>
      <div className="flex">
        <div className="w-1.5 shrink-0" style={{ background: color }} />
        <div className="min-w-0 flex-1 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="truncate text-[17px] font-semibold">{ground.name}</h3>
              <p className="mt-0.5 text-xs text-muted">{sourceLine(a, f)}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="board text-[34px]">{a.pm25 ?? '—'}</p>
              <p className="mt-1 text-xs font-medium" style={{ color: a.category === 'unknown' ? undefined : color }}>
                {a.category === 'unknown' ? 'no reading' : a.category}
              </p>
            </div>
          </div>
          {f && f.next24.length > 0 && <ForecastStrip forecast={f} />}
          {f && f.windows.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {f.windows.map((w) => (
                <span key={w.start} className="inline-flex items-center gap-1.5 rounded-full bg-paper px-2.5 py-1 text-xs">
                  <span className="h-2 w-2 rounded-full" style={{ background: BAND_COLOR[categorise(w.pm25)] }} />
                  {windowLabel(w.start, w.end)}, about {w.pm25}
                </span>
              ))}
            </div>
          )}
          <p className="mt-3 text-xs text-muted">Updated {ago(ground.latestAt)}</p>
        </div>
      </div>
    </article>
  );
}

/** Next 24 hours as bars: height and colour follow forecast PM2.5. */
function ForecastStrip({ forecast }: { forecast: AirForecast }) {
  // Scale to the day's own range so the shape of the day shows.
  const vals = forecast.next24.map((h) => h.value);
  const max = Math.max(...vals, 1);
  const min = Math.min(...vals);
  const height = (v: number) => (max === min ? 70 : 22 + (78 * (v - min)) / (max - min));
  const ticks = [0, 6, 12, 18].filter((i) => forecast.next24[i]);
  return (
    <div className="mt-4">
      <div className="flex h-14 items-end gap-[2px]" role="img" aria-label="PM2.5 forecast for the next 24 hours">
        {forecast.next24.map((h) => (
          <div
            key={h.at}
            title={`${istClock(h.at)}: ${h.value} µg/m³`}
            className="flex-1 rounded-t-[3px]"
            style={{ height: `${height(h.value)}%`, background: BAND_COLOR[categorise(h.value)] }}
          />
        ))}
      </div>
      <div className="relative mt-1 h-4 text-[11px] text-muted">
        {ticks.map((i) => (
          <span key={i} className="absolute" style={{ left: `${(i / forecast.next24.length) * 100}%` }}>
            {i === 0 ? 'Now' : istClock(forecast.next24[i].at)}
          </span>
        ))}
      </div>
    </div>
  );
}

function NewGround({
  picked,
  setPicked,
  onDone,
}: {
  picked: { lat: number; lon: number } | null;
  setPicked: (p: { lat: number; lon: number }) => void;
  onDone: () => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  const useMine = () => {
    if (!navigator.geolocation) return setError('This browser cannot share its location.');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        setPicked({ lat: p.coords.latitude, lon: p.coords.longitude });
      },
      () => {
        setLocating(false);
        setError('Location permission was denied. Tap the map instead.');
      },
      { timeout: 10_000 },
    );
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!picked) return setError('Tap the map, or use your location, to place the ground.');
    const { errors } = await client.models.Ground.create({ name, lat: picked.lat, lon: picked.lon });
    setError(errors ? errorText(errors) : null);
    if (!errors) {
      void client.queries.refreshAir();
      onDone();
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl border border-line bg-card p-4">
      <div className="flex items-center justify-between">
        <h2 className="board text-2xl">New ground</h2>
        <button type="button" onClick={onDone} className="rounded-lg p-1.5 text-muted hover:text-ink" aria-label="Close">
          <X size={18} />
        </button>
      </div>
      <p className="flex items-center gap-2 text-sm">
        <MapPin size={16} className={picked ? 'text-go' : 'text-muted'} />
        {picked ? `Placed at ${picked.lat.toFixed(4)}, ${picked.lon.toFixed(4)}` : 'Tap the map where the ground is.'}
      </p>
      <Button type="button" variant="ghost" onClick={useMine} disabled={locating}>
        <LocateFixed size={16} /> {locating ? 'Finding you' : "I'm at the ground"}
      </Button>
      <Field label="Name">
        <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="North campus ground" />
      </Field>
      <ErrorNote message={error} />
      <Button type="submit" className="w-full">
        Save ground
      </Button>
    </form>
  );
}
