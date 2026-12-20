import { AlertSwitch } from '../../lib/AlertSwitch';
import { Loading, OfflineNote, useLive } from '../../lib/live';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ChevronDown, LocateFixed, MapPin, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { aqiFromPm25, categorise, haversineKm, rankGrounds, type Category, type GroundAssessment, type Reading } from '../../../shared/air';
import type { Group, PlayLog } from '../../../shared/play';
import { GroupPicker, LogPlay, Outlook, PlayAdvice, ReportBurning, WeekTally, useGroup, usePlayLog } from './PlayParts';
import { correctedSeries, valueAtSmooth, type AirForecast, type HourValue } from '../../../shared/forecast';
import type { BacktestSummary } from '../../../shared/backtest';
import { weekTrend, type MonitorWeek } from '../../../shared/history';
import { client, errorText, localMode, parseJson, type Model } from '../../lib/amplify';
import { Headline, MapSheet } from '../../lib/layout';
import { MapView, type Mover, type Pin } from '../../lib/MapView';
import { airSeriesAt, useAirSpan } from '../../lib/airflow';
import { AirChart } from './AirChart';
import type { PageProps } from '../../lib/nav';
import { Button, Empty, ErrorNote, Field, Input, More, SIGNAL, cx, type Tone } from '../../lib/ui';
import { BAND_HI, agoT, useLang, useT, type T } from '../../lib/i18n';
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

const NEAR_NOW = 10 * 60_000;

export function AirPage(_: PageProps) {
  const { lang, t } = useLang();
  const [now, setNow] = useState(() => Date.now());
  // Each ground's chart picks its own time; a ground not listed is at now.
  const [times, setTimes] = useState<Record<string, number>>({});
  const [probe, setProbe] = useState<{ lat: number; lon: number; series: HourValue[] | null } | null>(null);
  useEffect(() => {
    const id = setInterval(() => {
      const n = Date.now();
      setNow(n);
      // A chart left near now keeps following now.
      setTimes((cur) => Object.fromEntries(Object.entries(cur).filter(([, ms]) => Math.abs(ms - now) >= NEAR_NOW)));
    }, 60_000);
    return () => clearInterval(id);
  }, [now]);
  const { items: grounds, status: loadStatus, retry, savedAt } = useLive<Ground>(() => client.models.Ground.observeQuery(), () => client.models.Ground.list({ limit: 1 }), 'grounds');
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<{ lat: number; lon: number } | null>(null);
  const [group, setGroup] = useGroup();
  const [log, addLog] = usePlayLog();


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

  // Each ground's model series, scaled to its station reading now (as the forecast is).
  const rawSpan = useAirSpan(
    ranked.map((r) => ({ id: r.ground.id, lat: r.ground.lat, lon: r.ground.lon })),
    true,
  );
  const span = useMemo(() => {
    const out: Record<string, HourValue[]> = {};
    for (const r of ranked) {
      const series = rawSpan[r.ground.id];
      if (!series) continue;
      out[r.ground.id] = correctedSeries(r.assessment, r.forecast, series, now);
    }
    return out;
  }, [rawSpan, ranked, now]);
  const atOf = (id: string) => times[id] ?? now;
  const isNowAt = (id: string) => Math.abs(atOf(id) - now) < NEAR_NOW;
  const setAtOf = (id: string) => (ms: number) => setTimes((cur) => ({ ...cur, [id]: ms }));
  /** PM2.5 at a ground at its chosen time: the station-corrected reading now, the model otherwise. */
  const pmAt = (r: Ranked): number | null => {
    if (isNowAt(r.ground.id) && r.assessment.pm25 !== null) return r.assessment.pm25;
    const v = span[r.ground.id] ? valueAtSmooth(span[r.ground.id], atOf(r.ground.id)) : undefined;
    return v === undefined ? r.assessment.pm25 : Math.round(v);
  };

  const pins: Pin[] = ranked.map((r, i) => {
    const pm = pmAt(r);
    return {
      id: r.ground.id,
      lat: r.ground.lat,
      lon: r.ground.lon,
      label: `${r.ground.name}: ${pm === null ? t('no reading', 'रीडिंग नहीं') : `AQI ${aqiFromPm25(pm)}`}`,
      color: pm === null ? BAND_COLOR.unknown : BAND_COLOR[categorise(pm)],
      radius: i === 0 ? 11 : 8,
      glow: pm !== null && pm > 120,
    };
  });
  // The AQI written on the map next to each ground, and wherever you tapped.
  const probePm = probe?.series ? valueAtSmooth(probe.series, now) : undefined;
  const badges: Mover[] = [
    ...ranked.flatMap((r) => {
      const pm = pmAt(r);
      return pm === null ? [] : [{ id: `aqi-${r.ground.id}`, lat: r.ground.lat, lon: r.ground.lon, label: String(aqiFromPm25(pm)), color: BAND_COLOR[categorise(pm)], title: r.ground.name }];
    }),
    ...(probe
      ? [
          {
            id: 'probe',
            lat: probe.lat,
            lon: probe.lon,
            label: probe.series && probe.series.length === 0 ? '?' : probePm === undefined ? '…' : `AQI ${aqiFromPm25(probePm)}`,
            color: probePm === undefined ? '#8a9bb0' : BAND_COLOR[categorise(probePm)],
          },
        ]
      : []),
  ];

  // The air between the grounds: their AQI blended across the map, fading out away from any reading.
  const field = {
    points: [
      ...ranked.flatMap((r) => {
        const pm = pmAt(r);
        return pm === null ? [] : [{ lat: r.ground.lat, lon: r.ground.lon, value: pm }];
      }),
      ...(probe && probePm !== undefined ? [{ lat: probe.lat, lon: probe.lon, value: probePm }] : []),
    ],
    color: (pm: number) => BAND_COLOR[categorise(pm)],
    reachKm: 3.5,
    opacity: 0.34,
  };

  const tapMap = async (p: { lat: number; lon: number }) => {
    setProbe({ ...p, series: null });
    const series = await airSeriesAt(p.lat, p.lon).catch(() => []);
    setProbe((cur) => (cur && cur.lat === p.lat && cur.lon === p.lon ? { ...p, series } : cur));
  };

  const refresh = async () => {
    setRefreshing(true);
    const { errors } = await client.queries.refreshAir();
    setRefreshing(false);
    setNote(errors ? errorText(errors) : null);
  };

  const best = ranked[0];
  const v = best ? airVerdict(best.assessment, best.forecast, t) : null;
  // Across your grounds now, the middle AQI: a stand-in for the city's, for the GRAP stage.
  const nowAqis = ranked.flatMap((r) => (r.assessment.pm25 === null ? [] : [aqiFromPm25(r.assessment.pm25)])).sort((a, b) => a - b);
  const cityAqi = nowAqis.length ? nowAqis[Math.floor(nowAqis.length / 2)] : null;
  /** A ground at least a band cleaner at the same time, for one that's Poor or worse. */
  const cleanerThan = (r: Ranked) => {
    const pm = pmAt(r);
    if (pm === null || ORDER.indexOf(categorise(pm)) < ORDER.indexOf('Poor')) return null;
    const better = ranked
      .filter((o) => o !== r)
      .map((o) => ({ o, pm: pmAt(o) }))
      // Worth the trip only if it's playable there (Moderate or better) and not across the city.
      .filter(
        (x): x is { o: Ranked; pm: number } =>
          x.pm !== null && ORDER.indexOf(categorise(x.pm)) <= ORDER.indexOf('Moderate') && haversineKm(r.ground, x.o.ground) <= 20,
      )
      .sort((a, b) => a.pm - b.pm)[0];
    return better ? { name: better.o.ground.name, aqi: aqiFromPm25(better.pm), km: Math.round(haversineKm(r.ground, better.o.ground) * 10) / 10 } : null;
  };

  return (
    <MapSheet
      map={(pad) => (
        <MapView fill fit={!adding && !probe} pins={pins} movers={badges} picked={picked} onPick={adding ? setPicked : tapMap} padBottom={pad + 56} zoom={11} legend={<AqiKey />} field={field} />
      )}
      overlay={
        <Headline tone={v && !adding && !probe ? (v.tone === 'safe' ? 'go' : v.tone === 'missed' ? 'stop' : 'sodium') : undefined}>
          {adding ? (
            t('Tap the map where the ground is.', 'मैप पर वहाँ टैप करें जहाँ ग्राउंड है।')
          ) : probe ? (
            <span className="flex items-center gap-2">
              <span className="min-w-0">
                {probe.series && probe.series.length === 0
                  ? t("Couldn't read the air here. Check your connection and tap again.", 'यहाँ की हवा नहीं पढ़ पाए। कनेक्शन देखकर फिर टैप करें।')
                  : probePm === undefined
                  ? t('Reading the air here…', 'यहाँ की हवा पढ़ रहे हैं…')
                  : t(
                      `Forecast here: AQI ${aqiFromPm25(probePm)}, ${categorise(probePm).toLowerCase()}. Save it to check it against nearby air monitors.`,
                      `यहाँ का अनुमान: AQI ${aqiFromPm25(probePm)}, ${BAND_HI[categorise(probePm)]}। पास के एयर मॉनिटर से मिलाने के लिए सेव करें।`,
                    )}
              </span>
              <button
                type="button"
                className="shrink-0 rounded-full border border-line px-2 py-0.5 text-sm font-medium transition-colors hover:border-ink"
                onClick={() => {
                  setPicked({ lat: probe.lat, lon: probe.lon });
                  setAdding(true);
                  setProbe(null);
                }}
              >
                {t('Save as ground', 'ग्राउंड बनाएँ')}
              </button>
              <button type="button" aria-label={t('Close', 'बंद करें')} className="shrink-0 rounded-full p-1 text-muted hover:text-ink" onClick={() => setProbe(null)}>
                <X size={16} />
              </button>
            </span>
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
      <p className="mt-1.5 text-base text-muted">
        {t('Where and when to play through a smog spell. Tap any spot on the map to read its air.', 'धुंध के दिनों में कहाँ और कब खेलें। किसी भी जगह की हवा जानने के लिए मैप पर टैप करें।')}
      </p>
      <ErrorNote message={note} />

      {best && v && <GroupPicker value={group} onChange={setGroup} />}
      {best && v && (
        <AirHero
          group={group}
          cityAqi={cityAqi}
          name={best.ground.name}
          verdict={v}
          series={span[best.ground.id]}
          forecast={best.forecast}
          nowPm={best.assessment.pm25}
          now={now}
          at={atOf(best.ground.id)}
          isNow={isNowAt(best.ground.id)}
          onAt={setAtOf(best.ground.id)}
        />
      )}

      <div className="mt-6 space-y-3">
        {loadStatus === 'offline' && <OfflineNote what="grounds" onRetry={retry} savedAt={savedAt} />}
        {loadStatus === 'loading' && ranked.length === 0 && <Loading what="grounds" />}
        {loadStatus === 'ready' && ranked.length === 0 && !adding && <Empty>{t('No grounds yet. Add the places you play.', 'अभी कोई ग्राउंड नहीं। जहाँ खेलते हैं वो जगह जोड़ें।')}</Empty>}
        {ranked.map((r, i) => (
          <GroundCard
            key={r.ground.id}
            r={r}
            best={i === 0}
            series={span[r.ground.id]}
            pm={pmAt(r)}
            now={now}
            at={atOf(r.ground.id)}
            onAt={setAtOf(r.ground.id)}
            isNow={isNowAt(r.ground.id)}
            cleaner={cleanerThan(r)}
            onLog={addLog}
          />
        ))}
      </div>
      {!localMode && ranked.length > 0 && (
        <AlertSwitch about={t('A notification when cleaner air opens up at your grounds, or a window falls through. No alerts at night.', 'ग्राउंड पर हवा साफ़ होने पर नोटिफ़िकेशन। रात में कोई अलर्ट नहीं।')} />
      )}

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

      <More label={t('More on the air', 'हवा के बारे में और')} className="mt-6">
        {best && <Outlook group={group} ground={best.ground.name} lat={best.ground.lat} lon={best.ground.lon} />}
        <WeekTally log={log} />
        <ReportBurning />
        <PastDays />
      </More>

      <p className="mt-4 text-xs text-muted">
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
          "(CAMS model, CC BY 4.0), corrected by kriging nearby OpenAQ stations (EPA NowCast) and a Kalman-filtered bias. Bands follow India's National AQI for PM2.5.",
          '(CAMS मॉडल, CC BY 4.0), पास के OpenAQ स्टेशन नज़दीक और ताज़ा हों तो उनसे सुधारा गया। स्तर भारत के राष्ट्रीय AQI (PM2.5) के अनुसार।',
        )}
      </p>
    </MapSheet>
  );
}

/** The backtest's result (scripts/backtest-air.ts writes public/backtest-air.json). */
function PastDays() {
  const t = useT();
  const [bt, setBt] = useState<{ days: number; monitors: string[]; summary: BacktestSummary } | null>(null);
  useEffect(() => {
    fetch('/backtest-air.json')
      .then((r) => (r.ok ? r.json() : null))
      .then(setBt)
      .catch(() => setBt(null));
  }, []);
  if (!bt || !bt.summary.mornings) return null;
  const { summary: s } = bt;
  const f = s.methods.forecast;
  const pm = s.methods.afternoon;
  const miss = s.afternoonMissed;
  return (
    <section className="mt-8 rounded-2xl border border-line bg-card p-4" aria-labelledby="past-days">
      <h2 id="past-days" className="font-semibold">
        {t(`Checked against the last ${bt.days} days`, `पिछले ${bt.days} दिनों पर जाँचा`)}
      </h2>
      <p className="mt-1 text-sm">
        {t(
          `On ${s.mornings} mornings at ${bt.monitors.length} Delhi monitors, the 2-hour window picked from each monitor's own forecast measured ${f.pm25} µg/m³ on average, against ${s.average} for a typical daytime window and ${s.best} for the cleanest one. It beat the day's average ${f.beatAverage}% of the time.`,
          `${bt.monitors.length} दिल्ली मॉनिटरों पर ${s.mornings} सुबहों में, मॉनिटर के अपने पूर्वानुमान से चुनी 2 घंटे की खिड़की में औसत ${f.pm25} µg/m³ मापा गया, जबकि आम दिन की खिड़की में ${s.average} और सबसे साफ़ में ${s.best}। ${f.beatAverage}% बार यह दिन के औसत से बेहतर रही।`,
        )}
      </p>
      <p className="mt-1.5 text-sm text-muted">
        {t(
          `Going out at 2:30 to 4:30 PM every day did about as well on average (${pm.pm25}). The forecast earns its keep on the days that afternoon isn't clean: on ${miss.mornings} such mornings its pick measured ${miss.forecast}, against ${miss.afternoon}.`,
          `हर दिन दोपहर 2:30 से 4:30 बजे जाना औसतन लगभग उतना ही अच्छा रहा (${pm.pm25})। पूर्वानुमान उन दिनों काम आता है जब दोपहर साफ़ नहीं होती: ऐसी ${miss.mornings} सुबहों में इसकी चुनी खिड़की ${miss.forecast} रही, दोपहर ${miss.afternoon}।`,
        )}
      </p>
    </section>
  );
}

function sourceLine(a: GroundAssessment, f: AirForecast | null, t: T) {
  if (a.method === 'stations+model')
    return t(
      `Checked against ${a.stationsUsed} air monitor${a.stationsUsed > 1 ? 's' : ''}, the nearest ${a.nearestKm!.toFixed(1)} km away`,
      `${a.stationsUsed} एयर मॉनिटर से मिलाया, सबसे पास ${a.nearestKm!.toFixed(1)} किमी दूर`,
    );
  if (a.stationsUsed > 0 && a.nearestKm !== null) {
    return t(
      `${a.stationsUsed} air monitor${a.stationsUsed > 1 ? 's' : ''}, the nearest ${a.nearestKm.toFixed(1)} km away, read ${a.freshestAgeMin} min ago`,
      `${a.stationsUsed} स्टेशन, सबसे पास ${a.nearestKm.toFixed(1)} किमी, ${a.freshestAgeMin} मिनट पुराना`,
    );
  }
  if (a.pm25 !== null && f) return t('Forecast only; no air monitor close enough to check it', 'सिर्फ़ पूर्वानुमान; मिलाने के लिए कोई एयर मॉनिटर पास नहीं');
  return t(a.note, a.pm25 === null ? 'पहली रीडिंग का इंतज़ार है।' : 'पास का कोई ताज़ा स्टेशन नहीं।');
}

const pctText = (c: number) => (c > 0.99 ? 'over 99%' : c < 0.01 ? 'under 1%' : `${Math.round(c * 100)}%`);

/** How a ground's estimate was made: the model, each station and its pull, and the range. */
function AirWorkings({ a, f }: { a: GroundAssessment; f: AirForecast | null }) {
  const t = useT();
  if (!a.factors?.length || a.pm25 === null) return null;
  const model = a.factors.find((f) => f.kind === 'model');
  const stations = a.factors.filter((f) => f.kind === 'station').sort((x, y) => (y.weight ?? 0) - (x.weight ?? 0));
  const correction = model && a.pm25 ? a.pm25 / model.pm25 : null;
  return (
    <details className="group mt-3 rounded-xl bg-paper/70 px-3 py-2">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium">
        {t('How this is worked out', 'यह कैसे निकाला')}
        <ChevronDown size={15} className="shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <ul className="mt-2 space-y-1.5 text-sm">
        {model && (
          <li className="flex items-baseline justify-between gap-3">
            <span className="text-muted">{t('CAMS forecast model, for this spot', 'CAMS पूर्वानुमान मॉडल, इस जगह के लिए')}</span>
            <span className="shrink-0 font-semibold tabular-nums">{model.pm25}</span>
          </li>
        )}
        {stations.map((f) => (
          <li key={f.name} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 text-muted">
              {f.name}, {f.km} km, {f.ageMin} min old{f.nowcast ? t(', 12-hour NowCast', ', 12 घंटे का NowCast') : ''}
              {f.vsModel != null && (
                <span className={f.vsModel >= 1 ? 'text-stop' : 'text-go'}>
                  {' '}
                  {t(
                    `(${f.vsModel >= 1 ? `${Math.round((f.vsModel - 1) * 100)}% above` : `${Math.round((1 - f.vsModel) * 100)}% below`} the model)`,
                    `(मॉडल से ${Math.round(Math.abs(f.vsModel - 1) * 100)}% ${f.vsModel >= 1 ? 'ज़्यादा' : 'कम'})`,
                  )}
                </span>
              )}
            </span>
            <span className="shrink-0 tabular-nums">
              <b>{f.pm25}</b>
              <span className="ml-1.5 text-xs text-muted">{t(`pull ${Math.round((f.weight ?? 0) * 100)}%`, `असर ${Math.round((f.weight ?? 0) * 100)}%`)}</span>
            </span>
          </li>
        ))}
        {a.leftOut?.map((l) => (
          <li key={`out-${l.name}`} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 text-muted">
              {t(
                `Left out: ${l.name}, the same ${l.pm25} for ${l.hours} hours in a row, likely a stuck sensor`,
                `छोड़ा गया: ${l.name}, लगातार ${l.hours} घंटे एक ही ${l.pm25}, सेंसर अटका लगता है`,
              )}
            </span>
            <span className="shrink-0 text-xs text-muted line-through tabular-nums">{l.pm25}</span>
          </li>
        ))}
        {correction && stations.length > 0 && (
          <li className="flex items-baseline justify-between gap-3">
            <span className="text-muted">{t('So the model is corrected here by', 'इसलिए यहाँ मॉडल में सुधार')}</span>
            <span className="shrink-0 font-semibold tabular-nums">×{correction.toFixed(2)}</span>
          </li>
        )}
        {f?.station && (
          <li className="flex items-baseline justify-between gap-3">
            <span className="text-muted">
              {t(
                `Next 24 hours: a forecast from the ${f.station.name} monitor's own last 3 days, blended with the corrected model`,
                `अगले 24 घंटे: ${f.station.name} मॉनिटर के पिछले 3 दिनों से बना पूर्वानुमान, सुधारे गए मॉडल के साथ मिलाकर`,
              )}
            </span>
            <span className="shrink-0 font-semibold tabular-nums">{Math.round(f.station.weight * 100)}%</span>
          </li>
        )}
        {model?.vsModel != null && stations.length === 0 && (
          <li className="flex items-baseline justify-between gap-3">
            <span className="text-muted">{t('Correction learned from earlier station readings', 'पिछली स्टेशन रीडिंग से सीखा सुधार')}</span>
            <span className="shrink-0 font-semibold tabular-nums">×{model.vsModel.toFixed(2)}</span>
          </li>
        )}
      </ul>
      <p className="mt-2 border-t border-line pt-2 text-sm">
        <b>
          {t(
            `PM2.5 most likely ${a.pm25}; 8 times in 10 between ${a.low} and ${a.high}.`,
            `PM2.5 सबसे संभावित ${a.pm25}; 10 में 8 बार ${a.low} से ${a.high} के बीच।`,
          )}
        </b>{' '}
        {a.chanceClean != null &&
          t(`${pctText(a.chanceClean)} chance it's Satisfactory or better.`, `संतोषजनक या बेहतर होने की ${pctText(a.chanceClean)} संभावना।`)}
      </p>
      <p className="mt-1.5 text-xs text-muted">
        {t(
          "Stations use EPA's NowCast; the model's error is spread from the stations by kriging, and a Kalman filter carries what it learns into the forecast.",
          'स्टेशन EPA के NowCast से; मॉडल की गलती क्रिगिंग से फैलाई जाती है, और Kalman फ़िल्टर इसे पूर्वानुमान में ले जाता है।',
        )}
        {f?.station &&
          t(
            " The monitor's forecast comes from Chronos-Bolt, Amazon's pretrained time-series model; replayed over three weeks of Delhi's monitors, the blend's error was a fifth lower than the corrected model alone.",
            ' मॉनिटर का पूर्वानुमान Chronos-Bolt से, जो Amazon का समय-श्रृंखला मॉडल है; दिल्ली के मॉनिटरों के तीन हफ़्तों पर जाँचने पर इस मेल की गलती अकेले मॉडल से पाँचवाँ हिस्सा कम रही।',
          )}
      </p>
    </details>
  );
}

const shortTime = (ms: number) => new Date(ms).toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).replace(/am|pm/, (x) => x.toUpperCase());

const HOUR = 3_600_000;

/**
 * The best ground's verdict over its coming hours, one block per hour in the
 * colour of its AQI band, with the cleanest window bracketed. Tap an hour to
 * see it on the map and the ground's chart.
 */
function AirHero({
  group,
  cityAqi,
  name,
  verdict,
  series,
  forecast,
  nowPm,
  now,
  at,
  isNow,
  onAt,
}: {
  name: string;
  verdict: { tone: Tone; title: string; sub: string };
  series?: HourValue[];
  forecast: AirForecast | null;
  nowPm: number | null;
  now: number;
  at: number;
  isNow: boolean;
  onAt: (ms: number) => void;
  group: Group;
  cityAqi: number | null;
}) {
  const t = useT();
  const w = forecast?.windows[0];
  // Blocks start on the clock's hours (in India, UTC hours fall on the half hour).
  const base = new Date(now).setMinutes(0, 0, 0);
  // At least a day, and far enough to show the window in full.
  const count = Math.min(36, Math.max(24, w ? Math.ceil((Date.parse(w.end) - base) / HOUR) + 2 : 24));
  const fromNext = (ms: number) => forecast?.next24.find((h) => Math.abs(Date.parse(h.at) - ms) < HOUR / 2)?.value;
  const hours = Array.from({ length: count }, (_, i) => {
    const ms = i === 0 ? now : base + i * HOUR;
    const pm = i === 0 && nowPm !== null ? nowPm : ((series && valueAtSmooth(series, ms)) ?? fromNext(base + i * HOUR));
    const h = new Date(base + i * HOUR).getHours();
    return { i, ms, pm: pm === undefined ? null : Math.round(pm), h, dark: h < 6 || h >= 19 };
  });
  if (hours.every((x) => x.pm === null)) return null;
  const picked = isNow ? 0 : Math.max(0, Math.min(count - 1, Math.round((at - base) / HOUR)));
  const cur = hours[picked];
  const wFrom = w ? Math.round((Date.parse(w.start) - base) / HOUR) : -1;
  const wLen = w ? Math.round((Date.parse(w.end) - Date.parse(w.start)) / HOUR) : 0;
  const showW = w && wFrom >= 0 && wFrom + wLen <= count;
  const wColor = w ? BAND_COLOR[categorise(w.pm25)] : undefined;
  const ticks = hours.filter((x) => x.i === 0 || (x.h % 6 === 0 && x.i >= Math.ceil(count / 6) && x.i <= count - 2));
  const when = (x: (typeof hours)[number]) => {
    const d = new Date(base + x.i * HOUR);
    const tomorrow = d.getDate() !== new Date(now).getDate();
    return x.i === 0 ? t('Now', 'अभी') : `${istClock(d.toISOString())}${tomorrow ? t(' tomorrow', ' कल') : ''}`;
  };
  return (
    <section className="air-hero mt-5 rounded-3xl border border-white bg-card px-5 pt-5 pb-4">
      <p className="text-sm text-muted">{t(`Best pick: ${name}`, `सबसे अच्छा: ${name}`)}</p>
      <p className="mt-1 flex items-center gap-3">
        <span className="size-3 shrink-0 rounded-full" style={{ background: SIGNAL[verdict.tone], boxShadow: `0 0 10px ${SIGNAL[verdict.tone]}` }} aria-hidden />
        <span className="board text-[32px] leading-tight text-ink sm:text-[38px]">{verdict.title}</span>
      </p>
      <p className="mt-1 text-base text-muted">{verdict.sub}</p>

      <div className="mt-5">
        <div className="relative h-6">
          {showW && (
            <span
              className="absolute bottom-1.5 flex flex-col items-center"
              style={{ left: `${(wFrom / count) * 100}%`, width: `${(wLen / count) * 100}%` }}
            >
              <span className="board absolute bottom-2 whitespace-nowrap text-sm" style={{ color: wColor }}>
                {istClock(w.start)} {t('to', 'से')} {istClock(w.end)}
              </span>
              <span className="h-1.5 w-full rounded-t-[3px] border-x-2 border-t-2" style={{ borderColor: wColor }} />
            </span>
          )}
        </div>
        <div role="radiogroup" aria-label={t(`AQI by the hour at ${name}`, `${name} पर हर घंटे का AQI`)} className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
          {hours.map((x) => {
            const cat = x.pm === null ? 'unknown' : categorise(x.pm);
            const on = x.i === picked;
            const inW = showW && x.i >= wFrom && x.i < wFrom + wLen;
            return (
              <button
                key={x.i}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={`${when(x)}: ${x.pm === null ? t('no reading', 'रीडिंग नहीं') : `AQI ${aqiFromPm25(x.pm)}, ${t(cat, BAND_HI[cat as Category] ?? cat)}`}`}
                onClick={() => onAt(x.ms)}
                className={cx('air-hour relative h-11 rounded-[4px] transition-[transform,opacity] duration-200', x.h === 0 && x.i > 0 && 'air-midnight', on && 'is-on')}
                style={{ background: BAND_COLOR[cat], opacity: x.dark && !inW && !on ? 0.5 : 1 }}
              />
            );
          })}
        </div>
        <div className="relative mt-1.5 h-4 text-xs text-muted">
          {ticks.map((x) => (
            <span key={x.i} className={cx('absolute whitespace-nowrap', x.i > 0 && '-translate-x-1/2')} style={{ left: `${(x.i / count) * 100}%` }}>
              {x.i === 0 ? t('Now', 'अभी') : x.h === 0 ? t('Midnight', 'आधी रात') : x.h === 12 ? t('Noon', 'दोपहर') : istClock(new Date(base + x.i * HOUR).toISOString())}
            </span>
          ))}
        </div>
      </div>

      <p className="mt-3 flex flex-wrap items-baseline gap-x-2 text-sm" aria-live="polite">
        <span className="font-medium">{when(cur)}:</span>
        {cur.pm === null ? (
          <span className="text-muted">{t('no reading', 'रीडिंग नहीं')}</span>
        ) : (
          <span>
            AQI <span className="board text-base tabular-nums">{aqiFromPm25(cur.pm)}</span>,{' '}
            <span style={{ color: BAND_COLOR[categorise(cur.pm)] }}>{t(categorise(cur.pm).toLowerCase(), BAND_HI[categorise(cur.pm)])}</span>
          </span>
        )}
        {isNow ? (
          <span className="text-xs text-muted">{t('Tap an hour to see it on the map. Faded hours are after dark.', 'मैप पर देखने के लिए कोई घंटा चुनें। हल्के घंटे अँधेरे के हैं।')}</span>
        ) : (
          <button type="button" className="text-sm font-semibold underline underline-offset-4" onClick={() => onAt(now)}>
            {t('Back to now', 'अभी पर लौटें')}
          </button>
        )}
      </p>
      <PlayAdvice group={group} hours={hours} at={cur} ground={name} cityAqi={cityAqi} />
    </section>
  );
}

function GroundCard({
  r,
  best,
  series,
  pm,
  now,
  at,
  onAt,
  isNow,
  cleaner,
  onLog,
}: {
  r: Ranked;
  best: boolean;
  cleaner: { name: string; aqi: number; km: number } | null;
  onLog: (l: PlayLog) => void;
  series?: HourValue[];
  pm: number | null;
  now: number;
  at: number;
  onAt: (ms: number) => void;
  isNow: boolean;
}) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  const { ground, assessment: a, forecast: f } = r;
  const cat = pm === null ? 'unknown' : categorise(pm);
  const color = BAND_COLOR[cat];
  return (
    <article className={cx('overflow-hidden rounded-2xl border bg-card transition-colors duration-300', best ? 'border-ink/30' : 'border-line')}>
      <div className="flex">
        <div className="w-1.5 shrink-0 transition-colors duration-300" style={{ background: color }} />
        <div className="min-w-0 flex-1 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-semibold">{ground.name}</h2>
              {isNow ? (
                <p className="mt-0.5 text-xs text-muted">{sourceLine(a, f, t)}</p>
              ) : (
                <p className="mt-0.5 text-xs text-muted">
                  {t(`Forecast for ${shortTime(at)}`, `${shortTime(at)} का पूर्वानुमान`)}
                  {' '}
                  <button type="button" className="font-semibold text-ink underline underline-offset-4" onClick={() => onAt(now)}>
                    {t('Back to now', 'अभी पर लौटें')}
                  </button>
                </p>
              )}
            </div>
            <div className="shrink-0 text-right">
              <p className="text-xs text-muted">AQI</p>
              <p className="board text-3xl tabular-nums">{pm === null ? '—' : aqiFromPm25(pm)}</p>
              <p className="mt-0.5 text-xs font-medium" style={{ color: cat === 'unknown' ? undefined : color }}>
                {cat === 'unknown' ? t('no reading', 'रीडिंग नहीं') : t(cat, BAND_HI[cat])}
              </p>
              {isNow && a.low != null && a.high != null && (
                <p className="mt-0.5 text-xs whitespace-nowrap text-muted tabular-nums">
                  {t(`likely ${aqiFromPm25(a.low)} to ${aqiFromPm25(a.high)}`, `संभवतः ${aqiFromPm25(a.low)} से ${aqiFromPm25(a.high)}`)}
                </p>
              )}
            </div>
          </div>
          {series ? <AirChart series={series} now={now} nowPm={a.pm25} at={at} onAt={onAt} /> : f && f.next24.length > 0 && <ForecastStrip forecast={f} />}
          {f && f.windows.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {f.windows.map((w) => (
                <button
                  key={w.start}
                  type="button"
                  onClick={() => onAt(Date.parse(w.start))}
                  className="inline-flex items-center gap-1.5 rounded-full bg-paper px-2.5 py-1 text-xs transition-colors hover:bg-frost"
                >
                  <span className="h-2 w-2 rounded-full" style={{ background: BAND_COLOR[categorise(w.pm25)] }} />
                  <span>
                    {windowLabel(w.start, w.end, t)}, {t(`AQI about ${aqiFromPm25(w.pm25)}`, `AQI लगभग ${aqiFromPm25(w.pm25)}`)}
                    {w.chanceClean != null && <span className="text-muted">{t(`, ${pctText(w.chanceClean)} chance clean`, `, ${pctText(w.chanceClean)} साफ़`)}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
          {cleaner && (
            <p className="mt-3 rounded-xl bg-go/10 px-3 py-2 text-sm">
              {t(
                `Cleaner ${isNow ? 'now' : 'then'}: ${cleaner.name}, AQI ${cleaner.aqi}, ${cleaner.km} km away.`,
                `${isNow ? 'अभी' : 'उस समय'} साफ़: ${cleaner.name}, AQI ${cleaner.aqi}, ${cleaner.km} किमी दूर।`,
              )}
            </p>
          )}
          {isNow && <QuietMonitors a={a} readings={ground.readings} />}
          {isNow && <AirWorkings a={a} f={f} />}
          {isNow && <MonitorWeekPanel readings={ground.readings} />}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p className="text-xs text-muted">
              {t('Updated', 'अपडेट')} {agoT(t, ground.latestAt)}
            </p>
            {isNow && <LogPlay ground={ground.name} pm={pm} onLog={onLog} />}
            {confirming ? (
              <span className="reveal inline-flex items-center gap-1 rounded-xl bg-stop/10 py-0.5 pr-0.5 pl-2.5 text-sm">
                {t('Remove this ground?', 'यह ग्राउंड हटाएँ?')}
                <Button variant="quiet" className="!min-h-8 !text-stop" onClick={() => client.models.Ground.delete({ id: ground.id })}>
                  {t('Remove', 'हटाएँ')}
                </Button>
                <Button variant="quiet" className="!min-h-8" onClick={() => setConfirming(false)}>
                  {t('Keep', 'रखें')}
                </Button>
              </span>
            ) : (
              <Button variant="quiet" className="!min-h-8 text-sm" onClick={() => setConfirming(true)}>
                <Trash2 size={15} /> {t('Remove', 'हटाएँ')}
              </Button>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

const ORDER: Category[] = ['Good', 'Satisfactory', 'Moderate', 'Poor', 'Very poor', 'Severe'];

/**
 * Air monitors near a ground that have gone quiet: CPCB's feed sometimes
 * stalls for hours. Say so, rather than leave "forecast only" unexplained.
 */
function QuietMonitors({ a, readings }: { a: GroundAssessment; readings: unknown }) {
  const t = useT();
  if (a.stationsUsed > 0) return null;
  const rs = parseJson<Reading[]>(readings as string) ?? [];
  const near = rs.filter((r) => r.distanceKm <= 30 && r.measuredAt);
  if (!near.length) return null;
  const last = Math.max(...near.map((r) => Date.parse(r.measuredAt)));
  if (!Number.isFinite(last)) return null;
  const since = istClock(new Date(last).toISOString()) + (Date.now() - last > 18 * HOUR ? new Date(last).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }).replace(/^/, ', ') : '');
  return (
    <p className="mt-3 rounded-xl bg-sodium/10 px-3 py-2 text-sm">
      {t(
        `The ${near.length} air monitor${near.length > 1 ? 's' : ''} near here ${near.length > 1 ? 'have' : 'has'} been quiet since ${since}, so this is the forecast alone until they report again.`,
        `यहाँ के पास ${near.length} एयर मॉनिटर ${since} से चुप हैं, इसलिए जब तक वे फिर रिपोर्ट न करें, यह सिर्फ़ पूर्वानुमान है।`,
      )}
    </p>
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
      <div className="relative mt-1 h-4 text-xs text-muted">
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

/** The map's colour key: the six AQI bands, Good to Severe. */
function AqiKey() {
  const t = useT();
  const bands: Category[] = ['Good', 'Satisfactory', 'Moderate', 'Poor', 'Very poor', 'Severe'];
  return (
    <div className="mb-1 ml-1 rounded-xl border border-line bg-card/95 px-2.5 py-2 shadow-sm backdrop-blur" role="img" aria-label={t('AQI colours, from Good to Severe', 'AQI के रंग, अच्छा से गंभीर तक')}>
      <div className="flex overflow-hidden rounded-full">
        {bands.map((b) => (
          <span key={b} title={b} className="h-2 w-6" style={{ background: BAND_COLOR[b] }} />
        ))}
      </div>
      <div className="mt-1 flex justify-between gap-4 text-[11px] leading-none text-muted">
        <span>{t('Good', BAND_HI.Good)}</span>
        <span>{t('Severe', BAND_HI.Severe)}</span>
      </div>
    </div>
  );
}

/**
 * The nearest working monitor's last 7 days, a bar a day: whether this spell
 * is easing or building. Fetched from OpenAQ only when opened.
 */
function MonitorWeekPanel({ readings }: { readings: unknown }) {
  const t = useT();
  const rs = (parseJson<Reading[]>(readings as string) ?? []).filter((r) => (r.stuckH ?? 0) < 6 && Date.now() - Date.parse(r.measuredAt) < 24 * HOUR).sort((a, b) => a.distanceKm - b.distanceKm);
  const near = rs[0];
  const [week, setWeek] = useState<MonitorWeek | null | 'loading' | 'failed'>(null);
  if (!near) return null;
  const load = async () => {
    if (week) return;
    setWeek('loading');
    try {
      const { data, errors } = await client.queries.monitorWeek({ stationId: near.stationId });
      const w = (typeof data === 'string' ? JSON.parse(data) : data) as MonitorWeek | null;
      setWeek(errors || !w || !w.days.length ? 'failed' : w);
    } catch {
      setWeek('failed');
    }
  };
  const trend = week && typeof week === 'object' ? weekTrend(week.days) : null;
  const max = week && typeof week === 'object' ? Math.max(...week.days.map((d) => d.avgAqi), 1) : 1;
  return (
    <details className="group mt-3 rounded-xl bg-paper/70 px-3 py-2" onToggle={(e) => (e.currentTarget.open ? void load() : undefined)}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium">
        {t(`Last 7 days at ${near.stationName}`, `${near.stationName} पर पिछले 7 दिन`)}
        <ChevronDown size={15} className="shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      {week === 'loading' && <p className="mt-2 text-sm text-muted">{t('Reading the monitor…', 'मॉनिटर पढ़ रहे हैं…')}</p>}
      {week === 'failed' && <p className="mt-2 text-sm text-muted">{t("This monitor's week isn't available right now.", 'इस मॉनिटर का हफ़्ता अभी नहीं मिल रहा।')}</p>}
      {week && typeof week === 'object' && (
        <>
          {trend && (
            <p className="mt-2 text-sm">
              {trend === 'better'
                ? t('Easing: the last two days were cleaner than the two before.', 'सुधर रहा है: पिछले दो दिन उससे पहले के दो दिनों से साफ़ थे।')
                : t('Building: the last two days were dirtier than the two before.', 'बिगड़ रहा है: पिछले दो दिन उससे पहले के दो दिनों से ज़्यादा गंदे थे।')}
            </p>
          )}
          <ol className="mt-2 flex h-24 items-end gap-1.5" aria-label={t('Average AQI each day', 'हर दिन का औसत AQI')}>
            {week.days.map((d) => (
              <li key={d.date} className="flex h-full flex-1 flex-col items-center justify-end gap-1" aria-label={`${d.date}: AQI ${d.avgAqi} on average, worst ${d.worstAqi}`}>
                <span className="text-[11px] font-semibold tabular-nums">{d.avgAqi}</span>
                <span className="w-full rounded-t-[4px]" style={{ height: `${Math.max(8, (d.avgAqi / max) * 60)}%`, background: BAND_COLOR[d.category] }} />
                <span className="text-[11px] text-muted">{new Date(`${d.date}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' })}</span>
              </li>
            ))}
          </ol>
          <p className="mt-1.5 text-xs text-muted">{t('Average AQI each day, from the monitor’s hourly readings on OpenAQ.', 'हर दिन का औसत AQI, OpenAQ पर मॉनिटर की घंटेवार रीडिंग से।')}</p>
        </>
      )}
    </details>
  );
}
