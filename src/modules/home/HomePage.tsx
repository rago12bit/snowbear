import { useEffect, useState } from 'react';
import { ChevronRight, CookingPot, HandHeart, Map as MapIcon, TrainFront, Wind, type LucideIcon } from 'lucide-react';
import { assessConnection } from '../../../shared/fog';
import { rankGrounds, type GroundAssessment } from '../../../shared/air';
import { remainingNeed, type ItemKind } from '../../../shared/relief';
import type { AirForecast } from '../../../shared/forecast';
import { toInput } from '../fog/tripInput';
import { tripVerdict } from '../fog/FogPage';
import { airVerdict } from '../air/bands';
import { useWinter } from '../today/TodayPage';
import { parseJson } from '../../lib/amplify';
import { useLang } from '../../lib/i18n';
import type { PageProps, TabId } from '../../lib/nav';
import { SIGNAL, cx, type Tone } from '../../lib/ui';
import { PolarScene } from './PolarScene';

interface Card {
  tab: TabId;
  Icon: LucideIcon;
  name: string;
  about: string;
  tone: Tone;
  status: string;
}

/** The front door: a winter scene and one card per part of the app, each with what matters there right now. */
export function HomePage({ goTo }: PageProps) {
  const { lang, t } = useLang();
  const { alerts, trips, grounds, recipes, relief } = useWinter();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const hour = now.getHours();
  const greeting =
    hour < 5 ? t('Still up?', 'अभी तक जाग रहे हैं?') : hour < 12 ? t('Good morning', 'सुप्रभात') : hour < 17 ? t('Good afternoon', 'नमस्कार') : t('Good evening', 'शुभ संध्या');
  const stamp = now.toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });

  const journeys = trips
    .filter((x) => x.active !== false)
    .map((trip) => ({ trip, live: assessConnection(toInput(trip)) }))
    .sort((a, b) => ({ missed: 0, tight: 1, safe: 2 })[a.live.level] - ({ missed: 0, tight: 1, safe: 2 })[b.live.level]);
  const top = journeys[0];
  const trainV = top ? tripVerdict(top.trip, top.live, t) : null;

  const ranked = rankGrounds(
    grounds
      .map((g) => ({ g, assessment: parseJson<GroundAssessment>(g.latest), forecast: parseJson<AirForecast>(g.forecast) }))
      .filter((x): x is { g: (typeof grounds)[number]; assessment: GroundAssessment; forecast: AirForecast | null } => !!x.assessment),
  );
  const air = ranked[0] ? airVerdict(ranked[0].assessment, ranked[0].forecast, t) : null;

  const bundles = relief.bundles.map((b) => ({ id: b.id, pointId: b.pointId, kind: b.kind as ItemKind, quantity: b.quantity, status: b.status ?? 'AVAILABLE', needId: b.needId }));
  const short = new Set(
    relief.needs
      .filter((n) => remainingNeed({ id: n.id, shelterId: n.shelterId, kind: n.kind as ItemKind, quantity: n.quantity, fulfilled: n.fulfilled ?? 0 }, bundles) > 0)
      .map((n) => n.shelterId),
  ).size;

  const ready = recipes.filter((r) => r.status === 'READY').length;
  const writing = recipes.filter((r) => r.status === 'TRANSCRIBING' || r.status === 'STRUCTURING').length;
  const unread = alerts.filter((a) => !a.read).length;

  const cards: Card[] = [
    {
      tab: 'today',
      Icon: MapIcon,
      name: t('Today', 'आज'),
      about: t('Everything on one map, through the day', 'पूरा दिन, एक मैप पर'),
      tone: unread ? 'tight' : 'safe',
      status: unread ? t(`${unread} alert${unread > 1 ? 's' : ''} waiting`, `${unread} सूचनाएँ`) : t('Nothing needs you', 'कुछ ज़रूरी नहीं'),
    },
    {
      tab: 'fog',
      Icon: TrainFront,
      name: t('Fog Watch', 'कोहरा निगरानी'),
      about: t('Will fog cost you the train?', 'कोहरे से ट्रेन तो नहीं छूटेगी?'),
      tone: top?.live.level ?? 'neutral',
      status: trainV ? trainV.title : t('Add a journey', 'यात्रा जोड़ें'),
    },
    {
      tab: 'air',
      Icon: Wind,
      name: t('Clear Air', 'साफ़ हवा'),
      about: t('When the smog lifts enough to play', 'कब धुंध छँटे और खेल सकें'),
      tone: air?.tone ?? 'neutral',
      status: air ? `${air.title}, ${ranked[0].g.name}` : t('Add a ground', 'ग्राउंड जोड़ें'),
    },
    {
      tab: 'kitchen',
      Icon: CookingPot,
      name: t('Andaaz Se', 'अंदाज़ से'),
      about: t("Family recipes, from the cook's own words", 'घर की रेसिपी, बनाने वाले की ज़ुबानी'),
      tone: writing ? 'tight' : ready ? 'safe' : 'neutral',
      status: writing ? t(`${writing} being written up`, `${writing} लिखी जा रही है`) : t(`${ready} recipe${ready === 1 ? '' : 's'} ready`, `${ready} रेसिपी तैयार`),
    },
    {
      tab: 'relief',
      Icon: HandHeart,
      name: t('Blanket Run', 'कंबल सेवा'),
      about: t('Warm clothes to the shelters that asked', 'गर्म कपड़े, ज़रूरतमंद रैन बसेरों तक'),
      tone: relief.needs.length === 0 ? 'neutral' : short ? 'tight' : 'safe',
      status: relief.needs.length === 0 ? t('No requests yet', 'अभी कोई माँग नहीं') : short ? t(`${short} shelter${short > 1 ? 's' : ''} still short`, `${short} रैन बसेरों में कमी`) : t('Every shelter covered', 'हर रैन बसेरे का इंतज़ाम'),
    },
  ];

  return (
    <div className="relative flex min-h-full flex-1 flex-col">
      <section className="polar-rise relative mx-auto w-full max-w-5xl px-5 pt-8 lg:px-10 lg:pt-14">
        <p className="text-sm font-medium text-ice-deep">{stamp}</p>
        <h1 className="board mt-1 text-4xl text-ink sm:text-[56px] lg:text-[72px]">{greeting}</h1>
        <p className="mt-3 max-w-[46ch] text-base text-muted lg:text-lg">
          {t('A calmer winter: trains through fog, air you can play in, recipes and warm clothes.', 'सुकून भरी सर्दी: कोहरे में ट्रेन, खेलने लायक हवा, रेसिपी और गर्म कपड़े।')}
        </p>
      </section>

      <section className="relative z-10 mx-auto mt-8 w-full max-w-5xl px-4 lg:mt-10 lg:px-10">
        <h2 className="sr-only">{t('Where to?', 'कहाँ जाना है?')}</h2>
        <ul className="grid gap-x-3 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((c, i) => (
            <li key={c.tab} className="polar-card snowcap min-w-0" style={{ animationDelay: `${120 + i * 70}ms` }}>
              <button
                type="button"
                onClick={() => goTo(c.tab)}
                className={cx(
                  'group flex h-full w-full items-start gap-3.5 rounded-2xl border border-white bg-white/80 p-4 text-left backdrop-blur-md',
                  'shadow-[0_14px_34px_-20px_rgb(27_79_163/0.55)] transition-[transform,box-shadow,background-color] duration-300 ease-out',
                  'hover:-translate-y-1 hover:bg-white hover:shadow-[0_20px_40px_-20px_rgb(27_79_163/0.6)]',
                )}
              >
                <span className="btn-ice grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white">
                  <c.Icon size={22} strokeWidth={2} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="board block text-2xl text-ink">{c.name}</span>
                  <span className="mt-0.5 block text-sm text-muted">{c.about}</span>
                  <span className="mt-2.5 flex items-center gap-2 text-sm font-medium text-ink">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: c.tone === 'neutral' ? '#9fb6c9' : SIGNAL[c.tone], boxShadow: c.tone === 'neutral' ? undefined : `0 0 10px ${SIGNAL[c.tone]}` }} />
                    <span className="min-w-0 truncate">{c.status}</span>
                  </span>
                </span>
                <ChevronRight size={20} className="mt-3 shrink-0 text-ice transition-transform duration-300 group-hover:translate-x-0.5" />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {/* The ground: grows to fill whatever height is left, bears along the bottom. */}
      <div className="relative -mt-4 min-h-[200px] flex-1 sm:min-h-[250px] lg:min-h-[300px]">
        <PolarScene className="absolute inset-x-0 bottom-0 h-[210px] w-full sm:h-[280px] lg:h-[340px]" />
      </div>
    </div>
  );
}
