import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { LocateFixed, MapPin, Plus, RefreshCw, X } from 'lucide-react';
import { categorise, rankGrounds, type GroundAssessment } from '../../../shared/air';
import type { AirForecast } from '../../../shared/forecast';
import { client, errorText, localMode, parseJson, type Model } from '../../lib/amplify';
import { Headline, MapSheet } from '../../lib/layout';
import { MapView, type Pin } from '../../lib/MapView';
import type { PageProps } from '../../lib/nav';
import { Board, Button, Empty, ErrorNote, Field, Input, cx } from '../../lib/ui';
import { BAND_HI, agoT, useT, type T } from '../../lib/i18n';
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
  const t = useT();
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
    label: `${ground.name}: ${assessment.pm25 ?? t('no reading', 'रीडिंग नहीं')}`,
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
  const v = best ? airVerdict(best.assessment, best.forecast, t) : null;

  return (
    <MapSheet
      map={(pad) => (
        <MapView fill fit={!adding} pins={pins} picked={picked} onPick={adding ? setPicked : undefined} padBottom={pad} zoom={11} />
      )}
      overlay={
        <Headline tone={v ? (v.tone === 'safe' ? 'go' : v.tone === 'missed' ? 'stop' : 'sodium') : undefined}>
          {adding ? (
            t('Tap the map where the ground is.', 'मैप पर वहाँ टैप करें जहाँ ग्राउंड है।')
          ) : best && v ? (
            <>
              {v.title} <span className="text-muted">{t(`at ${best.ground.name}`, `· ${best.ground.name}`)}</span>
            </>
          ) : (
            t('Add the grounds you play at.', 'जहाँ आप खेलते हैं, वे ग्राउंड जोड़ें।')
          )}
        </Headline>
      }
    >
      <div className="flex items-center justify-between gap-3">
        <h1 className="board text-3xl">{t('Clear Air', 'साफ़ हवा')}</h1>
        <Button variant="ghost" onClick={refresh} disabled={refreshing || grounds.length === 0}>
          <RefreshCw size={16} className={cx(refreshing && 'animate-spin')} />
          {refreshing ? t('Refreshing', 'रिफ़्रेश हो रहा है') : t('Refresh', 'रिफ़्रेश')}
        </Button>
      </div>
      <p className="mt-1.5 text-[15px] text-muted">{t('Where and when to play through a smog spell.', 'धुंध के दिनों में कहाँ और कब खेलें।')}</p>
      <ErrorNote message={note} />

      {best && v && (
        <div className="mt-5">
          <p className="mb-2 text-sm text-muted">
            {t('Best pick', 'सबसे अच्छा')}: {best.ground.name}
          </p>
          <Board tone={v.tone} sub={v.sub}>
            {v.title}
          </Board>
        </div>
      )}

      <div className="mt-6 space-y-3">
        {ranked.length === 0 && !adding && <Empty>{t('No grounds yet. Add the places you play.', 'अभी कोई ग्राउंड नहीं। जहाँ खेलते हैं वो जगह जोड़ें।')}</Empty>}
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
            <Plus size={16} /> {t('Add a ground', 'ग्राउंड जोड़ें')}
          </Button>
        )}
      </div>

      <p className="mt-8 text-xs text-muted">
        {localMode && (
          <>
            {t(
              'Sample day: these readings and the wind are made up to show how it works. Signed in, they come from the live sources below.',
              'नमूना दिन: ये रीडिंग और हवा दिखाने के लिए बनाई गई हैं। साइन इन करने पर ये नीचे दिए असली स्रोतों से आती हैं।',
            )}{' '}
          </>
        )}
        {t('Forecasts from', 'पूर्वानुमान')}{' '}
        <a className="underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Open-Meteo.com
        </a>{' '}
        {t(
          "(CAMS model, CC BY 4.0), corrected to nearby OpenAQ stations when they are close and fresh. Bands follow India's National AQI for PM2.5.",
          '(CAMS मॉडल, CC BY 4.0), पास के OpenAQ स्टेशन नज़दीक और ताज़ा हों तो उनसे सुधारा गया। स्तर भारत के राष्ट्रीय AQI (PM2.5) के अनुसार।',
        )}
      </p>
    </MapSheet>
  );
}

function sourceLine(a: GroundAssessment, f: AirForecast | null, t: T) {
  if (a.stationsUsed > 0 && a.nearestKm !== null) {
    return t(
      `${a.stationsUsed} station${a.stationsUsed > 1 ? 's' : ''}, nearest ${a.nearestKm.toFixed(1)} km, ${a.freshestAgeMin} min old`,
      `${a.stationsUsed} स्टेशन, सबसे पास ${a.nearestKm.toFixed(1)} किमी, ${a.freshestAgeMin} मिनट पुराना`,
    );
  }
  if (a.pm25 !== null && f) return t('Forecast model estimate; no station close enough', 'पूर्वानुमान मॉडल का अनुमान; कोई स्टेशन पास नहीं');
  return t(a.note, a.pm25 === null ? 'पहली रीडिंग का इंतज़ार है।' : 'पास का कोई ताज़ा स्टेशन नहीं।');
}

function GroundCard({ r, best }: { r: Ranked; best: boolean }) {
  const t = useT();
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
              <p className="mt-0.5 text-xs text-muted">{sourceLine(a, f, t)}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="board text-[34px]">{a.pm25 ?? '—'}</p>
              <p className="mt-1 text-xs font-medium" style={{ color: a.category === 'unknown' ? undefined : color }}>
                {a.category === 'unknown' ? t('no reading', 'रीडिंग नहीं') : t(a.category, BAND_HI[a.category])}
              </p>
            </div>
          </div>
          {f && f.next24.length > 0 && <ForecastStrip forecast={f} />}
          {f && f.windows.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {f.windows.map((w) => (
                <span key={w.start} className="inline-flex items-center gap-1.5 rounded-full bg-paper px-2.5 py-1 text-xs">
                  <span className="h-2 w-2 rounded-full" style={{ background: BAND_COLOR[categorise(w.pm25)] }} />
                  {windowLabel(w.start, w.end, t)}, {t(`about ${w.pm25}`, `लगभग ${w.pm25}`)}
                </span>
              ))}
            </div>
          )}
          <p className="mt-3 text-xs text-muted">
            {t('Updated', 'अपडेट')} {agoT(t, ground.latestAt)}
          </p>
        </div>
      </div>
    </article>
  );
}

/** Next 24 hours as bars: height and colour follow forecast PM2.5. */
function ForecastStrip({ forecast }: { forecast: AirForecast }) {
  const t = useT();
  // Scale to the day's own range so the shape of the day shows.
  const vals = forecast.next24.map((h) => h.value);
  const max = Math.max(...vals, 1);
  const min = Math.min(...vals);
  const height = (v: number) => (max === min ? 70 : 22 + (78 * (v - min)) / (max - min));
  const ticks = [0, 6, 12, 18].filter((i) => forecast.next24[i]);
  return (
    <div className="mt-4">
      <div className="flex h-14 items-end gap-[2px]" role="img" aria-label={t('PM2.5 forecast for the next 24 hours', 'अगले 24 घंटे का PM2.5 पूर्वानुमान')}>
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
            {i === 0 ? t('Now', 'अभी') : istClock(forecast.next24[i].at)}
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
  const t = useT();

  const useMine = () => {
    if (!navigator.geolocation) return setError(t('This browser cannot share its location.', 'यह ब्राउज़र आपकी लोकेशन नहीं बता सकता।'));
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        setPicked({ lat: p.coords.latitude, lon: p.coords.longitude });
      },
      () => {
        setLocating(false);
        setError(t('Location permission was denied. Tap the map instead.', 'लोकेशन की अनुमति नहीं मिली। मैप पर टैप करें।'));
      },
      { timeout: 10_000 },
    );
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!picked) return setError(t('Tap the map, or use your location, to place the ground.', 'ग्राउंड रखने के लिए मैप पर टैप करें या अपनी लोकेशन इस्तेमाल करें।'));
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
        <h2 className="board text-2xl">{t('New ground', 'नया ग्राउंड')}</h2>
        <button type="button" onClick={onDone} className="rounded-lg p-1.5 text-muted hover:text-ink" aria-label={t('Close', 'बंद करें')}>
          <X size={18} />
        </button>
      </div>
      <p className="flex items-center gap-2 text-sm">
        <MapPin size={16} className={picked ? 'text-go' : 'text-muted'} />
        {picked
          ? t(`Placed at ${picked.lat.toFixed(4)}, ${picked.lon.toFixed(4)}`, `यहाँ रखा: ${picked.lat.toFixed(4)}, ${picked.lon.toFixed(4)}`)
          : t('Tap the map where the ground is.', 'मैप पर वहाँ टैप करें जहाँ ग्राउंड है।')}
      </p>
      <Button type="button" variant="ghost" onClick={useMine} disabled={locating}>
        <LocateFixed size={16} /> {locating ? t('Finding you', 'लोकेशन ढूँढ रहे हैं') : t("I'm at the ground", 'मैं ग्राउंड पर हूँ')}
      </Button>
      <Field label={t('Name', 'नाम')}>
        <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder={t('North campus ground', 'नॉर्थ कैंपस ग्राउंड')} />
      </Field>
      <ErrorNote message={error} />
      <Button type="submit" className="w-full">
        {t('Save ground', 'ग्राउंड सेव करें')}
      </Button>
    </form>
  );
}
