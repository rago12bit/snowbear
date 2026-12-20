// Beyond "when": who's playing, how hard, a flag for the class group, when
// to stop, the week so far, and where to report smoke near a ground.

import { useEffect, useState } from 'react';
import { ExternalLink, Flag, Share2 } from 'lucide-react';
import { aqiFromPm25, categorise, type Category } from '../../../shared/air';
import { GROUPS, PLAY_TEXT, bestHourFor, grapStage, needsMask, playLevel, weekTally, type Group, type PlayLog } from '../../../shared/play';
import { bestDay, dayLevel, dayName, outlookDays, pm25Days, type OutlookDay } from '../../../shared/outlook';
import { shareCard } from '../../lib/shareCard';
import { localMode } from '../../lib/amplify';
import { sampleAir } from '../../lib/sampleDay';
import { Chip, More, cx } from '../../lib/ui';
import { BAND_HI, useLang, useT } from '../../lib/i18n';
import { BAND_COLOR, istClock } from './bands';

const GROUP_KEY = 'snowbear:play-group';
const LOG_KEY = 'snowbear:play-log';

/** Who's playing, remembered on this phone. */
export function useGroup(): [Group, (g: Group) => void] {
  const [g, setG] = useState<Group>(() => {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(GROUP_KEY) : null;
    return v === 'adults' || v === 'asthma' || v === 'kids' ? v : 'kids';
  });
  return [
    g,
    (next) => {
      setG(next);
      try {
        localStorage.setItem(GROUP_KEY, next);
      } catch {
        /* private mode: keep it for this visit */
      }
    },
  ];
}

export function GroupPicker({ value, onChange }: { value: Group; onChange: (g: Group) => void }) {
  const { lang } = useLang();
  const t = useT();
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium">{t("Who's playing?", 'कौन खेल रहा है?')}</span>
      <div className="flex gap-1.5" role="radiogroup" aria-label={t("Who's playing", 'कौन खेल रहा है')}>
        {GROUPS.map((g) => (
          <Chip key={g.id} role="radio" aria-checked={value === g.id} active={value === g.id} onClick={() => onChange(g.id)}>
            {lang === 'hi' ? g.hi : g.label}
          </Chip>
        ))}
      </div>
    </div>
  );
}

/** India's AQI colours by name, for a flag a coach can raise. */
const FLAG_NAME: Record<Category, string> = {
  Good: 'Green',
  Satisfactory: 'Light green',
  Moderate: 'Yellow',
  Poor: 'Orange',
  'Very poor': 'Red',
  Severe: 'Maroon',
};

export interface Hour {
  ms: number;
  pm: number | null;
  dark: boolean;
}

/**
 * How to play at the chosen hour for this group, the best hour today for
 * them, a mask note, today's flag to share, and the signs to stop.
 */
export function PlayAdvice({ group, hours, at, ground, cityAqi }: { group: Group; hours: Hour[]; at: Hour; ground: string; cityAqi: number | null }) {
  const t = useT();
  const [shared, setShared] = useState<string | null>(null);
  if (at.pm === null) return null;
  const aqi = aqiFromPm25(at.pm);
  const level = playLevel(aqi, group);
  const text = PLAY_TEXT[level];
  const best = bestHourFor(
    hours.map((h) => ({ ms: h.ms, aqi: h.pm === null ? null : aqiFromPm25(h.pm), dark: h.dark })),
    group,
  );
  const who = GROUPS.find((g) => g.id === group)!;
  const cat = categorise(at.pm);
  const isNow = Math.abs(at.ms - Date.now()) < 30 * 60_000;
  const when = isNow ? t('Now', 'अभी') : istClock(new Date(at.ms).toISOString());
  const stage = cityAqi !== null ? grapStage(cityAqi) : 0;
  const bestLine =
    best && best.ms !== at.ms
      ? t(
          `Best for ${who.label.toLowerCase()} today: ${istClock(new Date(best.ms).toISOString())}, AQI ${best.aqi}: ${PLAY_TEXT[best.level].en.toLowerCase()}.`,
          `${who.hi} के लिए आज सबसे अच्छा: ${istClock(new Date(best.ms).toISOString())}, AQI ${best.aqi}: ${PLAY_TEXT[best.level].hi}।`,
        )
      : null;
  const share = async () => {
    const r = await shareCard({
      kicker: `Today's air flag for ${ground}`,
      big: `${FLAG_NAME[cat]} flag`,
      lines: [
        `AQI ${aqi} at ${istClock(new Date(at.ms).toISOString())}, ${cat.toLowerCase()}.`,
        `${who.label}: ${text.en.toLowerCase()}. ${text.detailEn}`,
        ...(bestLine ? [bestLine] : []),
      ],
      color: BAND_COLOR[cat],
      file: 'air-flag',
    });
    setShared(r === 'shared' ? t('Shared.', 'भेज दिया।') : r === 'saved' ? t('Saved as a picture.', 'तस्वीर सेव हो गई।') : null);
  };
  return (
    <div className="mt-4 rounded-2xl border border-line bg-paper/70 p-3.5">
      <p className="flex items-center gap-2 text-base font-semibold">
        <Flag size={17} style={{ color: BAND_COLOR[cat] }} fill={BAND_COLOR[cat]} aria-hidden />
        {t(`${when}, ${who.label.toLowerCase()}: ${text.en.toLowerCase()}`, `${when}, ${who.hi}: ${text.hi}`)}
      </p>
      <p className="mt-0.5 text-sm text-muted">{t(text.detailEn, text.detailHi)}</p>
      {bestLine && <p className="mt-1.5 text-sm">{bestLine}</p>}
      {needsMask(aqi) && (
        <p className="mt-1.5 text-sm">
          {t(
            'Getting there: an N95 or FFP2 mask for the walk or ride; cloth masks don’t stop PM2.5. For games indoors, keep the windows shut.',
            'आने-जाने में N95 या FFP2 मास्क पहनें; कपड़े का मास्क PM2.5 नहीं रोकता। अंदर खेलें तो खिड़कियाँ बंद रखें।',
          )}
        </p>
      )}
      <More label={t('More for today', 'आज के लिए और')} className="mt-3 bg-white/70">
        {stage > 0 && (
          <p className="mt-3 text-sm">
            {t(
              `Likely GRAP Stage ${['', 'I', 'II', 'III', 'IV'][stage]} from your grounds' AQI now (only CAQM's order makes it official).${stage >= 3 ? ' At Stage III and IV schools can move classes online and outdoor sport is usually called off: check your school’s notice.' : ''}`,
              `आपके ग्राउंड के अभी के AQI से GRAP चरण ${['', 'I', 'II', 'III', 'IV'][stage]} संभव (आधिकारिक फ़ैसला CAQM का)।${stage >= 3 ? ' चरण III और IV में स्कूल ऑनलाइन हो सकते हैं और बाहर के खेल अक्सर बंद होते हैं: स्कूल की सूचना देखें।' : ''}`,
            )}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={share} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line bg-card px-3 text-sm font-medium hover:border-ink">
            <Share2 size={14} aria-hidden /> {t(`Share today's flag: ${FLAG_NAME[cat].toLowerCase()}`, `आज का झंडा भेजें: ${BAND_HI[cat]}`)}
          </button>
          {shared && (
            <span className="text-sm text-muted" role="status">
              {shared}
            </span>
          )}
        </div>
        <p className="mt-3 text-sm font-semibold">{t('When to stop play', 'खेल कब रोकें')}</p>
        <p className="mt-0.5 text-sm text-muted">
          {t(
            'Stop and rest indoors if anyone is coughing a lot, wheezing, short of breath, has a tight chest or feels dizzy. Anyone with asthma keeps their inhaler at the ground. Symptoms that don’t settle with rest need a doctor.',
            'अगर कोई बहुत खाँस रहा हो, साँस में घरघराहट, साँस फूलना, सीने में जकड़न या चक्कर हो, तो खेल रोककर अंदर आराम करें। अस्थमा वाले इनहेलर साथ रखें। आराम से ठीक न हो तो डॉक्टर को दिखाएँ।',
          )}
        </p>
      </More>
    </div>
  );
}

function readLog(): PlayLog[] {
  try {
    const v = JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** The week's play, from sessions logged on this phone. */
export function usePlayLog(): [PlayLog[], (l: PlayLog) => void] {
  const [log, setLog] = useState<PlayLog[]>(readLog);
  useEffect(() => {
    const on = (e: StorageEvent) => e.key === LOG_KEY && setLog(readLog());
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  }, []);
  return [
    log,
    (l) => {
      const next = [...readLog().filter((x) => Date.now() - Date.parse(x.at) < 30 * 86_400_000), l];
      try {
        localStorage.setItem(LOG_KEY, JSON.stringify(next));
      } catch {
        /* storage full or private mode */
      }
      setLog(next);
    },
  ];
}

export function WeekTally({ log }: { log: PlayLog[] }) {
  const t = useT();
  const w = weekTally(log);
  if (!w.sessions) return null;
  return (
    <p className="mt-3 rounded-2xl bg-frost/70 px-3.5 py-2.5 text-sm">
      {t(
        `This week: ${w.hours} h outside over ${w.sessions} session${w.sessions === 1 ? '' : 's'}, ${w.cleanHours} h of it in Satisfactory air or better.`,
        `इस हफ़्ते: ${w.sessions} बार में ${w.hours} घंटे बाहर, जिनमें ${w.cleanHours} घंटे संतोषजनक या बेहतर हवा में।`,
      )}
    </p>
  );
}

/** Log a session at a ground, at its AQI now. */
export function LogPlay({ ground, pm, onLog }: { ground: string; pm: number | null; onLog: (l: PlayLog) => void }) {
  const t = useT();
  const [mins, setMins] = useState(60);
  const [done, setDone] = useState(false);
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <select
        value={mins}
        onChange={(e) => setMins(Number(e.target.value))}
        aria-label={t('How long you played', 'कितनी देर खेले')}
        className="min-h-8 rounded-lg border border-line bg-card px-1.5 text-sm"
      >
        {[30, 60, 90, 120].map((m) => (
          <option key={m} value={m}>
            {m < 60 ? `${m} min` : `${m / 60} h`}
          </option>
        ))}
      </select>
      <button
        type="button"
        className={cx('min-h-8 rounded-lg px-2 font-medium underline underline-offset-4', done && 'text-go no-underline')}
        onClick={() => {
          onLog({ at: new Date().toISOString(), minutes: mins, aqi: pm === null ? null : aqiFromPm25(pm), ground });
          setDone(true);
          setTimeout(() => setDone(false), 2500);
        }}
      >
        {done ? t('Logged', 'दर्ज') : t('We played here', 'यहाँ खेले')}
      </button>
    </span>
  );
}

/** Garbage burning or construction dust near a ground goes to the Delhi government's own app. */
export function ReportBurning() {
  const t = useT();
  return (
    <p className="mt-6 rounded-2xl border border-dashed border-fog/70 bg-white/60 p-3.5 text-sm">
      <b>{t('Smoke or dust near a ground?', 'ग्राउंड के पास धुआँ या धूल?')}</b>{' '}
      {t(
        'Report garbage burning or open construction dust on the Delhi government’s Green Delhi app, with a photo. It goes to the department that acts on it.',
        'कूड़ा जलना या खुली निर्माण धूल दिल्ली सरकार के Green Delhi ऐप पर फ़ोटो के साथ बताएँ। शिकायत सीधे संबंधित विभाग को जाती है।',
      )}{' '}
      <a className="inline-flex items-center gap-1 font-semibold underline underline-offset-4" href="https://play.google.com/store/search?q=Green%20Delhi&c=apps" target="_blank" rel="noreferrer">
        {t('Find Green Delhi', 'Green Delhi खोजें')} <ExternalLink size={13} aria-hidden />
      </a>
    </p>
  );
}

/**
 * The sample day's next five days, from its own made-up smog so today agrees
 * with the rest of the page: a cleaner spell after tomorrow, then it builds again.
 */
function sampleDays(lat: number, lon: number): { at: string; value: number }[] {
  const ahead = [1, 0.9, 0.62, 0.8, 1.2];
  const start = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  const istDay0 = Math.floor((start + 5.5 * 3_600_000) / 86_400_000);
  return Array.from({ length: 5 * 24 }, (_, i) => {
    const ms = start + i * 3_600_000;
    const day = Math.floor((ms + 5.5 * 3_600_000) / 86_400_000) - istDay0;
    return { at: new Date(ms).toISOString(), value: sampleAir(lat, lon, ms) * (ahead[day] ?? 1) };
  });
}

/**
 * The next few days at a ground from the CAMS model's 5-day forecast: each
 * day's cleanest daylight hour and what it allows for who's playing.
 */
export function Outlook({ group, ground, lat, lon }: { group: Group; ground: string; lat: number; lon: number }) {
  const t = useT();
  const [days, setDays] = useState<OutlookDay[] | null | 'failed'>(null);
  useEffect(() => {
    let live = true;
    setDays(null);
    (localMode ? Promise.resolve(sampleDays(lat, lon)) : pm25Days(lat, lon))
      .then((h) => live && setDays(outlookDays(h)))
      .catch(() => live && setDays('failed'));
    return () => {
      live = false;
    };
  }, [lat, lon]);
  if (days === 'failed' || (days && days.length < 2)) return null;
  const who = GROUPS.find((g) => g.id === group)!;
  const top = days ? bestDay(days.slice(1), group) : null;
  return (
    <section className="mt-4 rounded-2xl border border-line bg-card p-3.5" aria-labelledby="outlook">
      <h2 id="outlook" className="font-semibold">
        {t(`The next few days at ${ground}`, `${ground} पर अगले कुछ दिन`)}
      </h2>
      {!days ? (
        <p className="mt-1 text-sm text-muted">{t('Reading the forecast…', 'पूर्वानुमान पढ़ रहे हैं…')}</p>
      ) : (
        <>
          {top && (
            <p className="mt-0.5 text-sm">
              {t(
                `Best ahead for ${who.label.toLowerCase()}: ${dayName(top.date)} around ${istClock(new Date(top.bestMs).toISOString())}, ${PLAY_TEXT[dayLevel(top, group)].en.toLowerCase()}.`,
                `${who.hi} के लिए आगे सबसे अच्छा: ${dayName(top.date)} लगभग ${istClock(new Date(top.bestMs).toISOString())}, ${PLAY_TEXT[dayLevel(top, group)].hi}।`,
              )}
            </p>
          )}
          <ol className="mt-2.5 grid grid-cols-5 gap-1.5">
            {days.slice(0, 5).map((d) => (
              <li
                key={d.date}
                className={cx('rounded-xl border px-1 py-2 text-center', top?.date === d.date ? 'border-ink' : 'border-line')}
                aria-label={`${dayName(d.date)}: best ${istClock(new Date(d.bestMs).toISOString())}, AQI ${d.bestAqi}, ${PLAY_TEXT[dayLevel(d, group)].en.toLowerCase()}`}
              >
                <span className="block text-xs font-medium">{dayName(d.date) === 'Tomorrow' ? t('Tmrw', 'कल') : dayName(d.date)}</span>
                <span className="mx-auto mt-1.5 block h-2 w-8 rounded-full" style={{ background: BAND_COLOR[d.category] }} aria-hidden />
                <span className="mt-1 block text-base font-semibold tabular-nums">{d.bestAqi}</span>
                <span className="block text-[11px] text-muted">{istClock(new Date(d.bestMs).toISOString())}</span>
              </li>
            ))}
          </ol>
          <p className="mt-2 text-xs text-muted">
            {t(
              "Each day's cleanest hour between 7 AM and 6 PM, from the CAMS model's forecast. Days further out are less certain, and no monitor has checked them yet.",
              'हर दिन सुबह 7 से शाम 6 के बीच का सबसे साफ़ घंटा, CAMS मॉडल के पूर्वानुमान से। आगे के दिन कम पक्के हैं, किसी मॉनिटर ने अभी जाँचा नहीं।',
            )}
          </p>
        </>
      )}
    </section>
  );
}
