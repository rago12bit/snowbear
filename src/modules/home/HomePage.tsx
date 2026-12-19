import { useEffect, useState } from 'react';
import { ArrowRight, ChevronRight, Loader2, Map as MapIcon, Plus, Volume2, VolumeX } from 'lucide-react';
import { assessConnection } from '../../../shared/fog';
import { rankGrounds, type GroundAssessment } from '../../../shared/air';
import { remainingNeed, type ItemKind } from '../../../shared/relief';
import type { AirForecast } from '../../../shared/forecast';
import { brief, type BriefTone } from '../../../shared/briefing';
import { toInput } from '../fog/tripInput';
import { tripVerdict } from '../fog/FogPage';
import { airVerdict } from '../air/bands';
import { useWinter } from '../today/TodayPage';
import { AskSnowbear } from '../today/Ask';
import { askSuggestions, dayFacts } from '../today/facts';
import { useOfficialShelters } from '../relief/data';
import { useTonightLows } from '../relief/extras';
import { parseJson } from '../../lib/amplify';
import { useLang } from '../../lib/i18n';
import { useSpeech } from '../../lib/speech';
import type { PageProps } from '../../lib/nav';
import { SIGNAL, cx } from '../../lib/ui';
import { SittingBear } from './Bears';
import { PolarScene } from './PolarScene';

const dot = (tone: BriefTone) => (tone === 'neutral' ? '#9fb6c9' : SIGNAL[tone]);

/** The front door: Snowbear greets you, says what matters today, and takes you there. */
export function HomePage({ goTo }: PageProps) {
  const { lang, t } = useLang();
  const { alerts, trips, grounds, relief, status: loaded, shared, crowd } = useWinter();
  const officialShelters = useOfficialShelters();
  const { speak, playing, loading } = useSpeech();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  // The bear waves hello when you arrive.
  const [waving, setWaving] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setWaving(false), 2200);
    return () => clearTimeout(id);
  }, []);

  const hour = now.getHours();
  const greeting =
    hour < 5 ? t('Still up?', 'अभी तक जाग रहे हैं?') : hour < 12 ? t('Good morning', 'सुप्रभात') : hour < 17 ? t('Good afternoon', 'नमस्कार') : t('Good evening', 'शुभ संध्या');
  const stamp = now.toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });

  const journeys = trips
    .filter((x) => x.active !== false)
    .map((trip) => ({ trip, live: assessConnection(toInput(trip, shared)) }))
    .sort((a, b) => ({ missed: 0, tight: 1, safe: 2 })[a.live.level] - ({ missed: 0, tight: 1, safe: 2 })[b.live.level]);
  const top = journeys[0];

  const ranked = rankGrounds(
    grounds
      .map((g) => ({ g, assessment: parseJson<GroundAssessment>(g.latest), forecast: parseJson<AirForecast>(g.forecast) }))
      .filter((x): x is { g: (typeof grounds)[number]; assessment: GroundAssessment; forecast: AirForecast | null } => !!x.assessment),
  );
  const air = ranked[0] ? airVerdict(ranked[0].assessment, ranked[0].forecast) : null;

  const bundles = relief.bundles.map((b) => ({ id: b.id, pointId: b.pointId, kind: b.kind as ItemKind, quantity: b.quantity, status: b.status ?? 'AVAILABLE', needId: b.needId }));
  const shortIds = [
    ...new Set(
      relief.needs
        .filter((n) => remainingNeed({ id: n.id, shelterId: n.shelterId, kind: n.kind as ItemKind, quantity: n.quantity, fulfilled: n.fulfilled ?? 0 }, bundles) > 0)
        .map((n) => n.shelterId),
    ),
  ];
  const short = shortIds.length;
  // Tonight's low at the shelters still asking: a cold night puts them first.
  const askingPlaces = (officialShelters?.shelters ?? []).filter((o) => shortIds.includes(o.id)).slice(0, 20);
  const lows = useTonightLows(askingPlaces);
  const lowVals = Object.values(lows).map((c) => c.low);
  const coldLow = lowVals.length ? Math.min(...lowVals) : null;
  const waiting = relief.bundles.filter((b) => b.status === 'AVAILABLE').reduce((n, b) => n + b.quantity, 0);

  const day = brief(
    {
      train: top ? { level: top.live.level, ...tripVerdict(top.trip, top.live) } : null,
      air: air && ranked[0] ? { tone: air.tone, title: air.title, sub: air.sub, ground: ranked[0].g.name } : null,
      blankets: { asked: relief.needs.length, short, waiting, coldLow },
      unread: alerts.filter((a) => !a.read).length,
    },
    greeting,
  );
  const facts = dayFacts({ now, journeys, crowd, ranked, relief, shelterNames: officialShelters?.shelters ?? [] });
  const suggestions = askSuggestions(journeys, ranked, relief);
  const ready = loaded === 'ready' || (loaded === 'offline' && (trips.length > 0 || grounds.length > 0 || relief.needs.length > 0));
  const reading = playing === 'brief' || loading === 'brief';

  // Features with nothing to show yet get a quiet way in under the day.
  const starts = day.actions.filter((a) => a.tab !== 'today' && !day.lines.some((l) => l.tab === a.tab));
  const mapLink = day.actions.find((a) => a.tab === 'today');

  return (
    <div className="relative flex min-h-full flex-1 flex-col">
      <div className="relative z-10 mx-auto w-full max-w-4xl px-4 pt-7 lg:px-8 lg:pt-10">
        <section className="polar-rise pr-24 sm:pr-40">
          <p className="text-sm font-medium text-ice-deep">{stamp}</p>
          <h1 className="board mt-1 text-[44px] text-ink sm:text-[60px] lg:text-[72px]">{greeting}</h1>
        </section>

        <section className="polar-card relative mt-4 lg:mt-5" aria-labelledby="bear-says" style={{ animationDelay: '120ms' }}>
          {/* Snowbear sits on the card's edge: keeps waving, bounces hello, and waves faster while it reads the day out. */}
          <svg
            viewBox="0 0 120 130"
            className={cx(
              'bear-poke bear-friend guide-bear absolute bottom-[calc(100%-12px)] right-4 z-10 h-[80px] w-[74px] sm:right-8 sm:h-[124px] sm:w-[114px]',
              (waving || playing === 'brief') && 'on',
              playing === 'brief' && 'talking',
            )}
            onPointerEnter={() => setWaving(true)}
            onPointerLeave={() => setWaving(false)}
            aria-hidden
          >
            <SittingBear wave />
          </svg>

          <div className="home-day overflow-hidden rounded-[28px] border border-white bg-white/85 backdrop-blur-md">
            <header className="flex min-h-12 items-center justify-between gap-3 px-5 pt-4 sm:px-7 sm:pt-5">
              <h2 id="bear-says" className="text-sm font-semibold text-ice-deep">
                {t('Your day, from Snowbear', 'आपका दिन, स्नोबेयर से')}
              </h2>
              {ready && (
                <button
                  type="button"
                  onClick={() => void speak('brief', day.spoken)}
                  className={cx(
                    'inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors',
                    reading ? 'border-ink bg-ink text-paper' : 'border-line bg-white text-ink hover:border-fog',
                  )}
                  aria-label={reading ? t('Stop reading', 'पढ़ना रोकें') : t('Read my day out loud', 'मेरा दिन सुनाएँ')}
                >
                  {loading === 'brief' ? <Loader2 size={14} className="animate-spin" /> : playing === 'brief' ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  {playing === 'brief' ? t('Stop', 'रोकें') : t('Listen', 'सुनें')}
                </button>
              )}
            </header>

            {!ready ? (
              <p className="px-5 pb-6 pt-2 text-[17px] leading-relaxed text-muted sm:px-7" aria-live="polite">
                {loaded === 'offline' ? t("I can't reach my notes right now. Check your connection and I'll try again.", 'अभी जानकारी तक नहीं पहुँच पा रहा। कनेक्शन देखें, मैं फिर कोशिश करूँगा।') : t('Let me look at your day…', 'आपका दिन देख रहा हूँ…')}
              </p>
            ) : day.lines.length === 0 ? (
              <div className="px-5 pb-6 pt-2 sm:px-7">
                <p className="max-w-[46ch] text-lg leading-relaxed text-ink sm:text-xl">{day.spoken}</p>
                <div className="mt-5 flex flex-wrap gap-2">
                  {day.actions.map((a, i) => (
                    <button
                      key={a.tab}
                      type="button"
                      onClick={() => goTo(a.tab)}
                      className={cx('inline-flex min-h-11 items-center gap-1.5 rounded-full px-4.5 text-sm font-semibold', i === 0 ? 'btn-ice text-white' : 'border border-line bg-white text-ink hover:border-fog')}
                    >
                      {a.label}
                      {i === 0 && <ArrowRight size={15} />}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <ul className="mt-1">
                  {day.lines.map((l, i) => (
                    <li key={l.tab} className="border-t border-line/70 first:border-t-0">
                      <button type="button" onClick={() => goTo(l.tab)} className="home-row group flex w-full items-start gap-3.5 px-5 py-4 text-left sm:gap-4 sm:px-7 sm:py-[18px]">
                        <span
                          className={cx('shrink-0 rounded-full', i === 0 ? 'mt-[13px] size-3 sm:mt-[17px]' : 'mt-[10px] size-2.5 sm:mt-[12px]')}
                          style={{ background: dot(l.tone), boxShadow: l.tone === 'neutral' ? undefined : `0 0 10px ${dot(l.tone)}` }}
                        />
                        <span className="min-w-0 flex-1">
                          <span className={cx('board block text-ink', i === 0 ? 'text-[30px] sm:text-[36px]' : 'text-[22px] sm:text-[26px]')}>{l.title}</span>
                          <span className="mt-1 block text-[15px] leading-snug text-muted sm:text-base">{l.sub}</span>
                        </span>
                        <span className="hidden shrink-0 items-center gap-0.5 self-center rounded-full px-3 py-1.5 text-sm font-semibold text-ice-deep transition-colors group-hover:bg-frost sm:inline-flex">
                          {l.action}
                          <ChevronRight size={16} className="transition-transform group-hover:translate-x-0.5" />
                        </span>
                        <ChevronRight size={18} className="shrink-0 self-center text-muted sm:hidden" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-center gap-2 border-t border-line/70 bg-frost/40 px-5 py-3 sm:px-7">
                  {mapLink && (
                    <button type="button" onClick={() => goTo('today')} className="inline-flex min-h-9 items-center gap-2 rounded-full text-sm font-semibold text-ink hover:text-ice-deep">
                      <MapIcon size={16} className="text-ice-deep" />
                      {mapLink.label}
                      {mapLink.count ? (
                        <span className="grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold text-white" style={{ background: dot(mapLink.tone) }} aria-label={`${mapLink.count} alert${mapLink.count > 1 ? 's' : ''}`}>
                          {mapLink.count}
                        </span>
                      ) : null}
                      <ChevronRight size={15} className="text-muted" />
                    </button>
                  )}
                  {starts.map((a) => (
                    <button key={a.tab} type="button" onClick={() => goTo(a.tab)} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-line bg-white px-3 text-sm font-medium text-ink hover:border-fog sm:ml-auto">
                      <Plus size={14} /> {a.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </section>

        {ready && (
          <section className="polar-card mt-5" style={{ animationDelay: '220ms' }}>
            <AskSnowbear compact facts={facts} suggestions={suggestions} placeholder={t('Ask Snowbear about your day', 'स्नोबेयर से अपने दिन के बारे में पूछें')} />
          </section>
        )}
      </div>

      {/* The ground: grows to fill whatever height is left, bears along the bottom. */}
      <div className="relative -mt-4 min-h-[190px] flex-1 sm:min-h-[250px] lg:min-h-[300px]">
        <PolarScene className="absolute inset-x-0 bottom-0 h-[200px] w-full sm:h-[280px] lg:h-[340px]" />
      </div>
    </div>
  );
}
