import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { PencilLine, X } from 'lucide-react';
import { client, errorText } from '../../lib/amplify';
import { useLang } from '../../lib/i18n';
import { Select, TrainPicker, type Option } from '../../lib/pickers';
import { loadTrain, stopTime, type Stop, type TrainRow } from '../../lib/rail';
import { Button, ErrorNote, Field, Input, clock, cx, toLocalInput } from '../../lib/ui';

interface LegDraft {
  train: TrainRow | null;
  stops: Stop[] | null;
  loading: boolean;
  from: string | null;
  to: string | null;
  /** The date the train leaves `from`, YYYY-MM-DD, on this device's calendar. */
  date: string;
  /** Typed by hand when the train isn't in the timetable. */
  manual: boolean;
  m: { trainNo: string; from: string; to: string; dep: string; arr: string };
}

/** "16:55" as "4:55 PM", as times read everywhere else in the app. */
const hhmmTo12 = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return Number.isFinite(h) ? `${((h + 11) % 12) + 1}:${String(m ?? 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` : hhmm;
};

const MIN = 60_000;
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + n));
};

const blank = (offsetMin: number): LegDraft => ({
  train: null,
  stops: null,
  loading: false,
  from: null,
  to: null,
  date: ymd(new Date()),
  manual: false,
  m: { trainNo: '', from: '', to: '', dep: toLocalInput(new Date(Date.now() + offsetMin * MIN)), arr: toLocalInput(new Date(Date.now() + (offsetMin + 90) * MIN)) },
});

/** When a drafted leg leaves and arrives, as ISO strings, or null if it isn't complete. */
function times(l: LegDraft): { trainNo: string; from: string; to: string; dep: string; arr: string } | null {
  if (l.manual) {
    if (!l.m.trainNo || !l.m.from || !l.m.to || !l.m.dep || !l.m.arr) return null;
    return { trainNo: l.m.trainNo, from: l.m.from, to: l.m.to, dep: new Date(l.m.dep).toISOString(), arr: new Date(l.m.arr).toISOString() };
  }
  if (!l.train || !l.stops || !l.from || !l.to) return null;
  const a = l.stops.find((s) => s.code === l.from);
  const b = l.stops.find((s) => s.code === l.to);
  if (!a || !b) return null;
  const start = addDays(l.date, -(a.day - 1)); // the day the train left its first station
  return {
    trainNo: l.train[0],
    from: a.name,
    to: b.name,
    dep: stopTime(start, a.day, (a.dep ?? a.arr)!),
    arr: stopTime(start, b.day, (b.arr ?? b.dep)!),
  };
}

export function NewTripForm({ onDone }: { onDone: () => void }) {
  const { t } = useLang();
  const [direct, setDirect] = useState<boolean | null>(null);
  const [label, setLabel] = useState('');
  const [one, setOne] = useState<LegDraft>(() => blank(30));
  const [two, setTwo] = useState<LegDraft>(() => blank(150));
  const [transfer, setTransfer] = useState(15);
  const [alts, setAlts] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const first = times(one);
  const second = direct ? null : times(two);

  // The connection leaves from where the first train ends: line up its date with that arrival.
  useEffect(() => {
    if (direct || !first || two.manual || !two.stops || !two.from) return;
    const stop = two.stops.find((s) => s.code === two.from);
    if (!stop?.dep) return;
    const arrival = Date.parse(first.arr);
    const candidates = [-1, 0, 1].map((n) => addDays(ymd(new Date(arrival)), n));
    const pick = candidates.find((d) => Date.parse(stopTime(addDays(d, -(stop.day - 1)), stop.day, stop.dep!)) >= arrival);
    if (pick && pick !== two.date) setTwo((x) => ({ ...x, date: pick }));
  }, [first?.arr, two.from, two.stops, direct]); // eslint-disable-line react-hooks/exhaustive-deps

  // "12553 12:40, 15708 14:10": later trains from the change station, on the connection's day.
  const parseAlts = () =>
    alts
      .split(',')
      .map((s) => s.trim().match(/^(\S+)\s+(\d{1,2}):(\d{2})$/))
      .filter((m): m is RegExpMatchArray => !!m)
      .map(([, trainNo, h, m]) => {
        const base = new Date(second!.dep);
        const d = new Date(base);
        d.setHours(Number(h), Number(m), 0, 0);
        if (d < base) d.setDate(d.getDate() + 1);
        return { trainNo, scheduledDep: d.toISOString() };
      });

  const ready = direct !== null && !!first && (direct || !!second);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || !first) return;
    setSaving(true);
    const leg = (l: NonNullable<typeof first>) => ({ trainNo: l.trainNo, from: l.from, to: l.to, scheduledDep: l.dep, scheduledArr: l.arr });
    const { errors } = await client.models.Trip.create({
      label: label || null,
      first: leg(first),
      second: second ? leg(second) : null,
      transferMin: direct ? null : transfer,
      alternatives: second ? parseAlts() : [],
      active: true,
    });
    setSaving(false);
    setError(errors ? errorText(errors) : null);
    if (!errors) onDone();
  };

  return (
    <form onSubmit={submit} className="space-y-5 rounded-2xl border border-line bg-card p-4 sm:p-5">
      <div className="flex items-center justify-between">
        <h2 className="board text-2xl">{t('New journey', 'नई यात्रा')}</h2>
        <button type="button" onClick={onDone} className="rounded-lg p-1.5 text-muted transition-colors hover:text-ink" aria-label={t('Close', 'बंद करें')}>
          <X size={18} />
        </button>
      </div>

      <fieldset>
        <legend className="mb-2 text-base font-semibold">{t('Is it one train, or do you change?', 'एक ही ट्रेन है, या बीच में बदलनी है?')}</legend>
        <div role="radiogroup" className="grid grid-cols-2 gap-2">
          {[
            { v: true, en: 'Direct train', hi: 'सीधी ट्रेन', subEn: 'One train all the way', subHi: 'एक ही ट्रेन से पूरी यात्रा' },
            { v: false, en: 'With a change', hi: 'बीच में बदलाव', subEn: 'Two trains, one change', subHi: 'दो ट्रेनें, एक बदलाव' },
          ].map((o) => (
            <button
              key={String(o.v)}
              type="button"
              role="radio"
              aria-checked={direct === o.v}
              onClick={() => setDirect(o.v)}
              className={cx(
                'rounded-xl border px-3 py-2.5 text-left transition-colors duration-200',
                direct === o.v ? 'border-ink bg-ink text-paper' : 'border-line bg-card hover:border-fog',
              )}
            >
              <span className="block text-base font-semibold">{t(o.en, o.hi)}</span>
              <span className={cx('block text-xs', direct === o.v ? 'text-paper/75' : 'text-muted')}>{t(o.subEn, o.subHi)}</span>
            </button>
          ))}
        </div>
      </fieldset>

      {direct !== null && (
        <div className="reveal space-y-5">
          <Field label={t('Name (optional)', 'नाम (ज़रूरी नहीं)')}>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('Home for the holidays', 'छुट्टियों में घर')} />
          </Field>

          <LegFields title={direct ? t('Your train', 'आपकी ट्रेन') : t('First train', 'पहली ट्रेन')} toLabel={direct ? t('To', 'कहाँ तक') : t('Change at', 'कहाँ बदलेंगे')} leg={one} setLeg={setOne} />

          {!direct && (
            <>
              <LegFields
                title={t('Connecting train', 'आगे की ट्रेन')}
                toLabel={t('To', 'कहाँ तक')}
                leg={two}
                setLeg={setTwo}
                fromHint={first?.to}
                after={first ? Date.parse(first.arr) : undefined}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('Time you need to change platforms', 'प्लेटफ़ॉर्म बदलने में लगने वाला समय')}>
                  <Select
                    value={transfer}
                    onChange={setTransfer}
                    options={[5, 10, 15, 20, 30, 45, 60].map((m) => ({ value: m, label: t(`${m} minutes`, `${m} मिनट`) }))}
                  />
                </Field>
                <Field
                  label={t('Later trains you could take instead', 'बाद की ट्रेनें जो आप ले सकते हैं')}
                  hint={t('Number and time, e.g. 12553 12:40, 15708 14:10', 'नंबर और समय, जैसे 12553 12:40, 15708 14:10')}
                >
                  <Input value={alts} onChange={(e) => setAlts(e.target.value)} />
                </Field>
              </div>
            </>
          )}

          <ErrorNote message={error} />
          <Button type="submit" disabled={saving || !ready} className="w-full">
            {saving ? t('Saving', 'सेव हो रहा है') : t('Watch this journey', 'इस यात्रा पर नज़र रखें')}
          </Button>
        </div>
      )}
    </form>
  );
}

/** One train: pick it, then where you board and get off, and the day. */
function LegFields({
  title,
  toLabel,
  leg,
  setLeg,
  fromHint,
  after,
}: {
  title: string;
  toLabel: string;
  leg: LegDraft;
  setLeg: (fn: (l: LegDraft) => LegDraft) => void;
  /** For a connection: the station the first train gets you to. */
  fromHint?: string;
  /** For a connection: when you get there, so earlier departures read as unreachable. */
  after?: number;
}) {
  const { lang, t } = useLang();

  const pickTrain = async (train: TrainRow | null) => {
    setLeg((l) => ({ ...l, train, stops: null, from: null, to: null, loading: !!train }));
    if (!train) return;
    const stops = await loadTrain(train[0]).catch(() => null);
    setLeg((l) => {
      if (l.train?.[0] !== train[0]) return l;
      if (!stops) return { ...l, loading: false, manual: true, m: { ...l.m, trainNo: train[0] } };
      const halts = stops.filter((s) => s.halts);
      const hinted = fromHint ? halts.find((s) => s.name.toLowerCase() === fromHint.toLowerCase()) : undefined;
      return { ...l, stops, loading: false, from: (hinted ?? halts[0]).code, to: fromHint ? null : halts[halts.length - 1].code };
    });
  };

  const halts = useMemo(() => leg.stops?.filter((s) => s.halts) ?? [], [leg.stops]);
  const fromIdx = halts.findIndex((s) => s.code === leg.from);
  const dayName = (day: number) => (day === 1 ? t('day 1', 'पहला दिन') : t(`day ${day}`, `दिन ${day}`));
  const stopOption = (s: Stop, kind: 'dep' | 'arr'): Option<string> => {
    const raw = kind === 'dep' ? (s.dep ?? s.arr) : (s.arr ?? s.dep);
    const time = raw ? hhmmTo12(raw) : null;
    return { value: s.code, label: s.name, sub: `${kind === 'dep' ? t('leaves', 'छूटती') : t('arrives', 'पहुँचती')} ${time ?? '—'}, ${dayName(s.day)}` };
  };

  const dates = useMemo(() => {
    const today = ymd(new Date());
    return Array.from({ length: 10 }, (_, i) => {
      const v = addDays(today, i);
      const d = new Date(`${v}T12:00:00`);
      const name = d.toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
      return { value: v, label: i === 0 ? t(`Today, ${name}`, `आज, ${name}`) : i === 1 ? t(`Tomorrow, ${name}`, `कल, ${name}`) : name };
    });
  }, [lang]); // eslint-disable-line react-hooks/exhaustive-deps

  const done = times(leg);
  const tooEarly = after !== undefined && done && Date.parse(done.dep) < after;

  return (
    <fieldset className="space-y-3 rounded-xl border border-line p-3 sm:p-4">
      <legend className="px-1 text-base font-semibold">{title}</legend>

      {!leg.manual ? (
        <>
          <Field label={t('Train', 'ट्रेन')}>
            <TrainPicker value={leg.train} onChange={pickTrain} />
          </Field>
          {leg.loading && <p className="text-sm text-muted">{t('Getting its stops…', 'स्टेशन लोड हो रहे हैं…')}</p>}
          {leg.stops && (
            <div className="reveal grid gap-3 sm:grid-cols-2">
              <Field label={t('From', 'कहाँ से')}>
                <Select
                  value={leg.from}
                  onChange={(from) => setLeg((l) => ({ ...l, from, to: l.to && halts.findIndex((s) => s.code === l.to) > halts.findIndex((s) => s.code === from) ? l.to : null }))}
                  options={halts.slice(0, -1).map((s) => stopOption(s, 'dep'))}
                  placeholder={t('Choose a station', 'स्टेशन चुनें')}
                />
              </Field>
              <Field label={toLabel}>
                <Select
                  value={leg.to}
                  onChange={(to) => setLeg((l) => ({ ...l, to }))}
                  options={halts.slice(fromIdx + 1).map((s) => stopOption(s, 'arr'))}
                  placeholder={t('Choose a station', 'स्टेशन चुनें')}
                />
              </Field>
              <Field label={t('Day you board', 'किस दिन चढ़ेंगे')}>
                <Select value={leg.date} onChange={(date) => setLeg((l) => ({ ...l, date }))} options={dates} />
              </Field>
            </div>
          )}
          {done && (
            <p className={cx('reveal rounded-lg px-3 py-2 text-sm', tooEarly ? 'bg-stop/10 text-stop' : 'bg-paper text-ink')}>
              {t(`Leaves ${done.from} ${when(done.dep, lang)}, reaches ${done.to} ${when(done.arr, lang)}.`, `${done.from} से ${when(done.dep, lang)} छूटेगी, ${done.to} ${when(done.arr, lang)} पहुँचेगी।`)}
              {tooEarly && ` ${t('That is before the first train gets in.', 'यह पहली ट्रेन के पहुँचने से पहले है।')}`}
            </p>
          )}
          <button
            type="button"
            onClick={() => setLeg((l) => ({ ...l, manual: true, m: { ...l.m, trainNo: l.train?.[0] ?? l.m.trainNo, from: fromHint ?? l.m.from } }))}
            className="inline-flex items-center gap-1.5 text-sm text-muted underline-offset-4 transition-colors hover:text-ink hover:underline"
          >
            <PencilLine size={14} /> {t('Not listed? Enter it by hand', 'सूची में नहीं? हाथ से भरें')}
          </button>
        </>
      ) : (
        <div className="reveal grid gap-3 sm:grid-cols-2">
          <p className="text-sm text-muted sm:col-span-2">
            {t("This train isn't in the timetable we have. Enter it yourself.", 'यह ट्रेन हमारी समय सारणी में नहीं है। ख़ुद भरें।')}{' '}
            <button type="button" className="underline underline-offset-4 hover:text-ink" onClick={() => setLeg((l) => ({ ...l, manual: false }))}>
              {t('Search again', 'फिर से खोजें')}
            </button>
          </p>
          {(
            [
              ['trainNo', t('Train number', 'ट्रेन नंबर'), 'text'],
              ['from', t('From', 'कहाँ से'), 'text'],
              ['to', toLabel, 'text'],
              ['dep', t('Leaves', 'निकलती है'), 'datetime-local'],
              ['arr', t('Gets in', 'पहुँचती है'), 'datetime-local'],
            ] as const
          ).map(([k, lbl, type]) => (
            <Field key={k} label={lbl}>
              <Input required type={type} value={leg.m[k]} onChange={(e) => setLeg((l) => ({ ...l, m: { ...l.m, [k]: e.target.value } }))} />
            </Field>
          ))}
        </div>
      )}
    </fieldset>
  );
}

const when = (iso: string, lang: string) =>
  `${new Date(iso).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'short' })} ${clock(iso)}`;
