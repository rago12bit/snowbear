import { useEffect, useState } from 'react';
import { ArrowRight, Loader2, Volume2, VolumeX } from 'lucide-react';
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
  const short = new Set(
    relief.needs
      .filter((n) => remainingNeed({ id: n.id, shelterId: n.shelterId, kind: n.kind as ItemKind, quantity: n.quantity, fulfilled: n.fulfilled ?? 0 }, bundles) > 0)
      .map((n) => n.shelterId),
  ).size;
  const waiting = relief.bundles.filter((b) => b.status === 'AVAILABLE').reduce((n, b) => n + b.quantity, 0);

  const day = brief(
    {
      train: top ? { level: top.live.level, ...tripVerdict(top.trip, top.live) } : null,
      air: air && ranked[0] ? { tone: air.tone, title: air.title, sub: air.sub, ground: ranked[0].g.name } : null,
      blankets: { asked: relief.needs.length, short, waiting },
      unread: alerts.filter((a) => !a.read).length,
    },
    greeting,
  );
  const facts = dayFacts({ now, journeys, crowd, ranked, relief, shelterNames: officialShelters?.shelters ?? [] });
  const suggestions = askSuggestions(journeys, ranked, relief);
  const ready = loaded === 'ready' || (loaded === 'offline' && (trips.length > 0 || grounds.length > 0 || relief.needs.length > 0));
  const reading = playing === 'brief' || loading === 'brief';

  return (
    <div className="relative flex min-h-full flex-1 flex-col">
      <section className="polar-rise relative mx-auto w-full max-w-5xl px-5 pt-7 lg:px-10 lg:pt-12">
        <p className="text-sm font-medium text-ice-deep">{stamp}</p>
        <h1 className="board mt-1 text-4xl text-ink sm:text-[56px] lg:text-[64px]">{greeting}</h1>
      </section>

      <section className="polar-card relative z-10 mx-auto mt-5 w-full max-w-5xl px-4 lg:mt-7 lg:px-10" aria-labelledby="bear-says" style={{ animationDelay: '120ms' }}>
        <div className="flex flex-col items-start gap-2.5 sm:flex-row sm:gap-4">
          {/* Snowbear, who keeps waving, bounces hello and waves faster while it reads the day out. */}
          <svg
            viewBox="0 0 120 130"
            className={cx('bear-poke bear-friend guide-bear ml-2 h-[76px] w-[70px] shrink-0 sm:ml-0 sm:mt-4 sm:h-32 sm:w-[118px]', (waving || playing === 'brief') && 'on', playing === 'brief' && 'talking')}
            onPointerEnter={() => setWaving(true)}
            onPointerLeave={() => setWaving(false)}
            aria-hidden
          >
            <SittingBear wave />
          </svg>

          <div className="speech w-full min-w-0 flex-1 rounded-3xl border border-white bg-white/90 p-4 shadow-[0_16px_40px_-22px_rgb(27_79_163/0.6)] backdrop-blur-md sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 id="bear-says" className="text-sm font-semibold text-ice-deep">
                {t('Snowbear', 'स्नोबेयर')}
              </h2>
              {ready && (
                <button
                  type="button"
                  onClick={() => void speak('brief', day.spoken)}
                  className={cx(
                    'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors',
                    reading ? 'border-ink bg-ink text-paper' : 'border-line text-ink hover:border-fog',
                  )}
                  aria-label={reading ? t('Stop reading', 'पढ़ना रोकें') : t('Read my day out loud', 'मेरा दिन सुनाएँ')}
                >
                  {loading === 'brief' ? <Loader2 size={13} className="animate-spin" /> : playing === 'brief' ? <VolumeX size={13} /> : <Volume2 size={13} />}
                  {playing === 'brief' ? t('Stop', 'रोकें') : t('Listen', 'सुनें')}
                </button>
              )}
            </div>

            {!ready ? (
              <p className="mt-2 text-[17px] leading-relaxed text-muted" aria-live="polite">
                {loaded === 'offline' ? t("I can't reach my notes right now. Check your connection and I'll try again.", 'अभी जानकारी तक नहीं पहुँच पा रहा। कनेक्शन देखें, मैं फिर कोशिश करूँगा।') : t('Let me look at your day…', 'आपका दिन देख रहा हूँ…')}
              </p>
            ) : day.lines.length === 0 ? (
              <p className="mt-2 text-[17px] leading-relaxed text-ink">{day.spoken}</p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {day.lines.map((l) => (
                  <li key={l.tab}>
                    <button type="button" onClick={() => goTo(l.tab)} className="group flex w-full items-start gap-2.5 rounded-lg text-left text-[16px] leading-snug text-ink sm:text-[17px]">
                      <span className="mt-[7px] h-2 w-2 shrink-0 rounded-full" style={{ background: dot(l.tone), boxShadow: l.tone === 'neutral' ? undefined : `0 0 8px ${dot(l.tone)}` }} />
                      <span className="underline-offset-4 group-hover:underline">{l.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {ready && (
              <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                {day.actions.map((a, i) => (
                  <button
                    key={a.tab}
                    type="button"
                    onClick={() => goTo(a.tab)}
                    className={cx(
                      'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full px-3.5 text-center text-sm leading-tight font-semibold transition-[transform,background-color,border-color] duration-200 hover:-translate-y-0.5 sm:px-4',
                      i === 0 ? 'btn-ice col-span-2 text-white' : 'border border-line bg-white text-ink hover:border-fog',
                      // An odd one out at the end of the phone grid takes the whole row.
                      i > 0 && i === day.actions.length - 1 && (day.actions.length - 1) % 2 === 1 && 'col-span-2',
                    )}
                    aria-label={a.count ? `${a.label}, ${a.count} alert${a.count > 1 ? 's' : ''}` : undefined}
                  >
                    {i > 0 && a.tone !== 'neutral' && !a.count && <span className="h-1.5 w-1.5 rounded-full" style={{ background: dot(a.tone) }} />}
                    {a.label}
                    {a.count ? (
                      <span className="grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold text-white" style={{ background: dot(a.tone) }}>
                        {a.count}
                      </span>
                    ) : null}
                    {i === 0 && <ArrowRight size={15} />}
                  </button>
                ))}
              </div>
            )}

            {ready && (
              <div className="mt-4 border-t border-line pt-3">
                <AskSnowbear compact facts={facts} suggestions={suggestions} placeholder={t('Ask me about your day', 'अपने दिन के बारे में पूछें')} />
              </div>
            )}
          </div>
        </div>
      </section>

      {/* The ground: grows to fill whatever height is left, bears along the bottom. */}
      <div className="relative -mt-4 min-h-[190px] flex-1 sm:min-h-[250px] lg:min-h-[300px]">
        <PolarScene className="absolute inset-x-0 bottom-0 h-[200px] w-full sm:h-[280px] lg:h-[340px]" />
      </div>
    </div>
  );
}
