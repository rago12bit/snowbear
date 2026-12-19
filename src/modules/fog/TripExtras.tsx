// Around a late train: every later train with its own chance, the full-fare
// refund while it's still possible, a calendar entry with an alarm, when to
// leave to meet someone, recent nights on this train, a night stuck at the
// change, help on board, and what's shown with no signal.

import { useEffect, useMemo, useState } from 'react';
import { BellRing, CalendarPlus, Car, History, LifeBuoy, Moon, ReceiptIndianRupee, WifiOff } from 'lucide-react';
import type { ConnectionAssessment } from '../../../shared/fog';
import { TDR_URL, journeyIcs, leaveAt, nightsFromReports, refundOpen } from '../../../shared/journey';
import { downloadText } from '../../lib/shareCard';
import { useRoads } from '../relief/extras';
import { weekReports } from './riders';
import type { Model } from '../../lib/amplify';
import { Button, clock, cx } from '../../lib/ui';
import { useT } from '../../lib/i18n';

type Trip = Model<'Trip'>;
const MIN = 60_000;
const pct = (c: number) => (c > 0.99 ? 'over 99%' : c < 0.01 ? 'under 1%' : `${Math.round(c * 100)}%`);
const clockMs = (ms: number) => clock(new Date(ms).toISOString());

/** When the journey most likely ends: the last train in, or plan B's. */
export function journeyEnd(trip: Trip, live: ConnectionAssessment): { at: number; place: string; trainNo: string } {
  const second = trip.second;
  if (!second) return { at: Date.parse(trip.first.scheduledArr) + (live.arrival.p50 ?? 0) * MIN, place: trip.first.to, trainNo: trip.first.trainNo };
  const dep = Date.parse(second.scheduledDep) + (second.delayMin ?? 0) * MIN;
  const arr = Date.parse(second.scheduledArr) + (second.delayMin ?? 0) * MIN;
  const b = live.level === 'missed' ? live.nextOption : undefined;
  if (b) return { at: Date.parse(b.scheduledDep) + (b.delayMin ?? 0) * MIN + (arr - dep), place: second.to, trainNo: b.trainNo };
  return { at: arr, place: second.to, trainNo: second.trainNo };
}

/** Every later train saved for the change, each with its own chance. */
export function LaterTrains({ trip, live }: { trip: Trip; live: ConnectionAssessment }) {
  const t = useT();
  const options = live.options ?? [];
  if (!trip.second || options.length === 0) return null;
  return (
    <div className="mt-3 rounded-2xl border border-line bg-card/80 px-4 py-3">
      <p className="text-sm font-medium">{t(`If you miss ${trip.second.trainNo} at ${trip.first.to}`, `अगर ${trip.first.to} पर ${trip.second.trainNo} छूटे`)}</p>
      <ul className="mt-1.5 space-y-1 text-sm">
        {options.map((o) => {
          const tone = o.makeChance >= 0.8 ? 'text-go' : o.makeChance >= 0.5 ? 'text-sodium' : 'text-stop';
          return (
            <li key={o.trainNo + o.scheduledDep} className="flex items-baseline justify-between gap-3">
              <span>
                <b>{o.trainNo}</b>, {clockMs(Date.parse(o.scheduledDep) + (o.delayMin ?? 0) * MIN)}
              </span>
              <span className={cx('font-semibold tabular-nums', tone)}>{t(`${pct(o.makeChance)} likely`, `${pct(o.makeChance)} संभावना`)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Over three hours late and not yet left: the full fare can come back. */
export function RefundNote({ trip, delayMin }: { trip: Trip; delayMin: number }) {
  const t = useT();
  if (!refundOpen({ scheduledDep: trip.first.scheduledDep, delayMin })) return null;
  const leaves = clockMs(Date.parse(trip.first.scheduledDep) + delayMin * MIN);
  return (
    <div className="mt-3 flex gap-2.5 rounded-2xl border border-sodium/50 bg-sodium/10 px-3.5 py-3 text-sm">
      <ReceiptIndianRupee size={17} className="mt-0.5 shrink-0 text-sodium" aria-hidden />
      <p>
        <b>{t(`${trip.first.trainNo} is over 3 hours late.`, `${trip.first.trainNo} 3 घंटे से ज़्यादा लेट है।`)}</b>{' '}
        {t(
          `If you decide not to travel, Indian Railways refunds the full fare, but only if you file a TDR before the train actually leaves (likely ${leaves}). On IRCTC: My Account, My Transactions, File TDR.`,
          `अगर आप यात्रा नहीं करते, तो रेलवे पूरा किराया लौटाता है, पर तभी जब ट्रेन के असल में निकलने (लगभग ${leaves}) से पहले TDR भरें। IRCTC पर: My Account, My Transactions, File TDR।`,
        )}{' '}
        <a className="font-semibold underline underline-offset-4" href={TDR_URL} target="_blank" rel="noreferrer">
          IRCTC
        </a>
      </p>
    </div>
  );
}

/** A calendar entry for the journey, with an alarm before the last stop. */
export function CalendarButton({ trip, live }: { trip: Trip; live: ConnectionAssessment }) {
  const t = useT();
  const [alarm, setAlarm] = useState(30);
  const end = journeyEnd(trip, live);
  const start = Date.parse(trip.first.scheduledDep) + (trip.first.delayMin ?? 0) * MIN;
  const add = () =>
    downloadText(
      `${trip.first.trainNo}-journey.ics`,
      'text/calendar',
      journeyIcs({
        uid: `${trip.id}@snowbear`,
        title: `${trip.first.trainNo}${trip.second ? ` + ${end.trainNo}` : ''}: ${trip.first.from} to ${end.place}`,
        startMs: start,
        endMs: end.at,
        where: end.place,
        note: `Likely at ${end.place} around ${clockMs(end.at)}. Times as Snowbear estimated them when added; add it again after a delay changes.`,
        alarmMin: alarm,
      }),
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Button variant="ghost" onClick={add}>
        <CalendarPlus size={16} /> {t('Add to calendar', 'कैलेंडर में जोड़ें')}
      </Button>
      <label className="inline-flex items-center gap-1 text-sm text-muted">
        <BellRing size={14} aria-hidden />
        <select value={alarm} onChange={(e) => setAlarm(Number(e.target.value))} className="min-h-8 rounded-lg border border-line bg-card px-1.5 text-sm text-ink" aria-label={t('Alarm before you get in', 'पहुँचने से पहले अलार्म')}>
          {[15, 30, 45, 60].map((m) => (
            <option key={m} value={m}>
              {t(`wake me ${m} min before ${end.place}`, `${end.place} से ${m} मिनट पहले जगाएँ`)}
            </option>
          ))}
        </select>
      </label>
    </span>
  );
}

/** Meeting someone off the train: road time from here to the station, and when to set off. */
export function PickupTime({ trip, live, station }: { trip: Trip; live: ConnectionAssessment; station?: { lat: number; lon: number } }) {
  const t = useT();
  const [here, setHere] = useState<{ lat: number; lon: number } | null>(null);
  const [state, setState] = useState<'idle' | 'locating' | 'denied'>('idle');
  const end = journeyEnd(trip, live);
  const pairs = useMemo(() => (here && station ? [{ id: 'pickup', from: here, to: station }] : []), [here, station]);
  const road = useRoads(pairs).pickup;
  if (!station) return null;
  const locate = () => {
    if (!navigator.geolocation) return setState('denied');
    setState('locating');
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setHere({ lat: p.coords.latitude, lon: p.coords.longitude });
        setState('idle');
      },
      () => setState('denied'),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  };
  return (
    <div className="mt-3 rounded-2xl border border-line bg-card/80 px-4 py-3 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <Car size={16} className="text-ice" aria-hidden /> {t(`Meeting someone off ${end.trainNo} at ${end.place}?`, `${end.place} पर ${end.trainNo} से किसी को लेने जा रहे हैं?`)}
      </p>
      {!here ? (
        <p className="mt-1">
          <button type="button" onClick={locate} disabled={state === 'locating'} className="font-semibold text-ice-deep underline underline-offset-4 disabled:opacity-60">
            {state === 'locating' ? t('Finding where you are…', 'आपकी जगह ढूँढ रहे हैं…') : t('Work out when to leave from where I am', 'मेरी जगह से निकलने का समय निकालें')}
          </button>
          {state === 'denied' && <span className="ml-2 text-muted">{t('Location is off for Snowbear.', 'Snowbear के लिए लोकेशन बंद है।')}</span>}
        </p>
      ) : !road ? (
        <p className="mt-1 text-muted">{t('Checking the roads…', 'रास्ता देख रहे हैं…')}</p>
      ) : (
        <p className="mt-1">
          {t(
            `Leave by ${clockMs(leaveAt(end.at, road.min))}: about ${road.min} min by road (${road.km} km) with today's traffic, to be there 10 min before it's likely in at ${clockMs(end.at)}.`,
            `${clockMs(leaveAt(end.at, road.min))} तक निकलें: आज के ट्रैफ़िक में सड़क से लगभग ${road.min} मिनट (${road.km} किमी), ताकि ${clockMs(end.at)} पर ट्रेन आने से 10 मिनट पहले पहुँचें।`,
          )}
        </p>
      )}
    </div>
  );
}

/** How late this train ran on recent nights, from riders' reports. */
export function LastWeek({ trainNo }: { trainNo: string }) {
  const t = useT();
  const [nights, setNights] = useState<ReturnType<typeof nightsFromReports> | null>(null);
  useEffect(() => {
    let alive = true;
    weekReports(trainNo)
      .then((r) => alive && setNights(nightsFromReports(r)))
      .catch(() => alive && setNights([]));
    return () => {
      alive = false;
    };
  }, [trainNo]);
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const past = (nights ?? []).filter((n) => n.date !== today);
  if (!past.length) return null;
  const label = (d: string) => new Date(`${d}T12:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  return (
    <div className="mt-3 rounded-2xl border border-line bg-card/80 px-4 py-3 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <History size={15} className="text-ice" aria-hidden /> {t(`${trainNo} on recent nights`, `पिछली रातों में ${trainNo}`)}
      </p>
      <ul className="mt-1.5 space-y-0.5">
        {past.map((n) => (
          <li key={n.date} className="flex justify-between gap-3">
            <span className="text-muted">{label(n.date)}</span>
            <span className={cx('tabular-nums', n.delayMin >= 60 ? 'font-semibold text-stop' : n.delayMin >= 15 ? 'text-sodium' : 'text-go')}>
              {n.delayMin ? t(`${n.delayMin} min late`, `${n.delayMin} मिनट लेट`) : t('on time', 'समय पर')}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted">{t("The last report riders shared each night; a rough guide, not the railway's record.", 'हर रात यात्रियों की आख़िरी सूचना; मोटा अंदाज़ा, रेलवे का रिकॉर्ड नहीं।')}</p>
    </div>
  );
}

const inDelhi = (p?: { lat: number; lon: number }) => !!p && p.lat > 28.4 && p.lat < 28.9 && p.lon > 76.83 && p.lon < 77.35;

/** Stuck at the change at night: where to wait, and Delhi's night shelters near the station. */
export function OvernightHelp({ trip, live, station, onShelters }: { trip: Trip; live: ConnectionAssessment; station?: { lat: number; lon: number }; onShelters: () => void }) {
  const t = useT();
  if (!trip.second || live.level !== 'missed') return null;
  const inAt = Date.parse(trip.first.scheduledArr) + live.arrival.p50 * MIN;
  const next = live.nextOption ? Date.parse(live.nextOption.scheduledDep) : null;
  const hour = new Date(inAt).getHours();
  const night = hour >= 22 || hour < 6;
  const wait = next === null ? Infinity : next - inAt;
  // Worth saying for a wait of hours, or for more than an hour and a half in the small hours.
  if (!(wait > 3 * 3_600_000 || (night && wait > 90 * MIN))) return null;
  return (
    <div className="mt-3 flex gap-2.5 rounded-2xl border border-line bg-card/80 px-3.5 py-3 text-sm">
      <Moon size={16} className="mt-0.5 shrink-0 text-ice" aria-hidden />
      <div>
        <p>
          {t(
            `${next === null ? 'No later train saved' : `A wait of ${Math.round(wait / 3_600_000)} h`} at ${trip.first.to}${night ? ', overnight' : ''}? Ask at the enquiry counter for the waiting hall (your ticket gets you in), or book a retiring room at the station through IRCTC.`,
            `${trip.first.to} पर${night ? ' रात भर' : ''} लंबा इंतज़ार? पूछताछ काउंटर पर प्रतीक्षालय पूछें (टिकट से प्रवेश), या IRCTC से स्टेशन का रिटायरिंग रूम बुक करें।`,
          )}
        </p>
        {inDelhi(station) && (
          <button type="button" onClick={onShelters} className="mt-1 font-semibold text-ice-deep underline underline-offset-4">
            {t('Night shelters near the station', 'स्टेशन के पास रैन बसेरे')}
          </button>
        )}
      </div>
    </div>
  );
}

/** Indian Railways' own help: 139 and Rail Madad. */
export function HelpOnTrain() {
  const t = useT();
  return (
    <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <LifeBuoy size={15} className="text-ice" aria-hidden />
      <span>{t('Help on the train:', 'ट्रेन में मदद:')}</span>
      <a href="tel:139" className="font-semibold underline underline-offset-4">
        {t('Call 139', '139 पर कॉल')}
      </a>
      <a href="https://railmadad.indianrailways.gov.in/" target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4">
        Rail Madad
      </a>
    </p>
  );
}

/** With no signal, say the times are the timetable plus the last delay heard, and since when. */
export function SignalNote() {
  const t = useT();
  const [offSince, setOffSince] = useState<number | null>(() => (typeof navigator !== 'undefined' && navigator.onLine === false ? Date.now() : null));
  useEffect(() => {
    const off = () => setOffSince((s) => s ?? Date.now());
    const on = () => setOffSince(null);
    window.addEventListener('offline', off);
    window.addEventListener('online', on);
    return () => {
      window.removeEventListener('offline', off);
      window.removeEventListener('online', on);
    };
  }, []);
  if (offSince === null) return null;
  return (
    <p className="mt-3 flex items-start gap-2 rounded-xl bg-sodium/10 px-3 py-2 text-sm" role="status">
      <WifiOff size={15} className="mt-0.5 shrink-0" aria-hidden />
      {t(
        `No signal since ${clockMs(offSince)}. The train keeps moving on the timetable and the last delay heard, so treat these times as estimates until you're back online.`,
        `${clockMs(offSince)} से सिग्नल नहीं। ट्रेन टाइमटेबल और आख़िरी सूचना के हिसाब से दिखाई जा रही है, इसलिए ऑनलाइन होने तक ये समय अनुमान हैं।`,
      )}
    </p>
  );
}
