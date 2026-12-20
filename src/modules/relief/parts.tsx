import { useState, type ReactNode } from 'react';
import { BedDouble, Building2, ChevronLeft, MapPinned, MessageCircle, Minus, Navigation, Phone, Plus, Share2, Tent, Thermometer, Users } from 'lucide-react';
import type { ItemKind } from '../../../shared/relief';
import { SIGNAL, clock, cx } from '../../lib/ui';
import { coldLevel } from '../../../shared/relief';
import { KINDS, KIND_LABEL, STALE_NIGHTS, WHO_LABEL, bedsTonight, directionsTo, lastCount, nightLabel, plural, tel, typeLabel, useShelterNights, whoFor, type AnyShelter } from './data';
import { coldTone, type Cold, type Road } from './extras';

/** "Step 2 of 3", with the steps as dots. */
export function Steps({ at, of, title, onBack }: { at: number; of: number; title: string; onBack: () => void }) {
  return (
    // Pinned while the step scrolls, so the question stays in view.
    <div className="sticky top-0 z-10 -mx-4 mb-4 bg-white/90 px-4 pt-2 pb-3 backdrop-blur-md lg:-top-7 lg:-mx-6 lg:px-6 lg:pt-5">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} className="-ml-1.5 rounded-lg p-1.5 text-muted hover:bg-frost hover:text-ink" aria-label="Back">
          <ChevronLeft size={20} />
        </button>
        {of > 1 ? (
          <>
            <span className="text-sm text-muted">
              Step {at} of {of}
            </span>
            <span className="ml-auto flex gap-1.5" aria-hidden>
              {Array.from({ length: of }, (_, i) => (
                <span key={i} className={cx('h-1.5 rounded-full transition-all duration-300', i < at ? 'w-6 bg-ice' : 'w-3 bg-line')} />
              ))}
            </span>
          </>
        ) : (
          <span className="text-sm text-muted">Blanket Run</span>
        )}
      </div>
      <h2 key={title} className="reveal board mt-2 text-3xl text-ink">
        {title}
      </h2>
    </div>
  );
}

const KIND_EMOJI: Record<ItemKind, string> = { blanket: '🛏️', jacket: '🧥', sweater: '🧶', socks: '🧦', cap: '🧢', mattress: '🛌', durrie: '🧵', other: '📦' };

export function KindPicker({ value, onChange }: { value: ItemKind; onChange: (k: ItemKind) => void }) {
  return (
    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="What">
      {KINDS.map((k) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={value === k}
          onClick={() => onChange(k)}
          className={cx(
            'flex flex-col items-center gap-1 rounded-2xl border px-2 py-3 text-sm transition-[background-color,border-color,transform] duration-200',
            value === k ? 'border-ice bg-frost/70 font-semibold text-ice-deep' : 'border-line bg-card text-ink hover:-translate-y-0.5 hover:border-ice/50',
          )}
        >
          <span className="text-2xl" aria-hidden>
            {KIND_EMOJI[k]}
          </span>
          {KIND_LABEL[k]}
        </button>
      ))}
    </div>
  );
}

export function Quantity({ value, onChange, kind }: { value: number; onChange: (n: number) => void; kind: ItemKind }) {
  const step = (d: number) => onChange(Math.max(1, Math.min(999, value + d)));
  return (
    <div className="flex items-center gap-3">
      <button type="button" onClick={() => step(-1)} disabled={value <= 1} className="grid h-11 w-11 place-items-center rounded-full border border-line bg-card hover:border-ice disabled:opacity-40" aria-label="Fewer">
        <Minus size={18} />
      </button>
      <input
        type="number"
        min={1}
        value={value}
        onChange={(e) => onChange(Math.max(1, Math.min(999, Math.round(Number(e.target.value) || 1))))}
        className="qty-input h-12 w-20 rounded-xl border border-line bg-card text-center text-2xl font-semibold tabular-nums text-ink outline-none focus:border-ice"
        aria-label="How many"
      />
      <button type="button" onClick={() => step(1)} className="grid h-11 w-11 place-items-center rounded-full border border-line bg-card hover:border-ice" aria-label="More">
        <Plus size={18} />
      </button>
      <span className="text-base font-medium text-ink">{plural(value, kind).replace(/^\d+ /, '')}</span>
      <span className="ml-auto flex gap-1.5">
        {[5, 10, 25].map((n) => (
          <button key={n} type="button" onClick={() => onChange(n)} className={cx(
              'grid h-9 min-w-10 place-items-center rounded-full border px-2.5 text-sm font-medium tabular-nums transition-colors',
              value === n ? 'border-ice bg-frost text-ice-deep' : 'border-line bg-card text-muted hover:border-ice/50 hover:text-ink',
            )}>
            {n}
          </button>
        ))}
      </span>
    </div>
  );
}

/** A choosable row in a list of places. */
export function PlaceRow({
  title,
  sub,
  badges,
  selected,
  onClick,
  right,
}: {
  title: string;
  sub?: ReactNode;
  badges?: ReactNode;
  selected?: boolean;
  onClick: () => void;
  right?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cx(
        'flex w-full items-start gap-3 rounded-2xl border p-3.5 text-left transition-[background-color,border-color,box-shadow] duration-200',
        selected ? 'border-ice bg-frost/60 shadow-[0_0_0_3px_rgb(42_111_211/0.15)]' : 'border-line bg-card hover:border-ice/50',
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-ink">{title}</span>
        {sub && <span className="mt-0.5 block text-sm text-muted">{sub}</span>}
        {badges && <span className="mt-2 flex flex-wrap gap-1.5">{badges}</span>}
      </span>
      {right}
    </button>
  );
}

export function Pill({ children, tone = 'ice' }: { children: ReactNode; tone?: 'ice' | 'stop' | 'go' | 'sodium' | 'muted' }) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
        tone === 'ice' && 'bg-frost text-ice-deep',
        tone === 'stop' && 'bg-stop/10 text-stop',
        tone === 'go' && 'bg-go/10 text-go',
        tone === 'sodium' && 'bg-sodium/15 text-sodium-ink',
        tone === 'muted' && 'bg-paper text-muted',
      )}
    >
      {children}
    </span>
  );
}

export function ColdPill({ cold }: { cold?: Cold }) {
  if (!cold) return null;
  const tone = coldTone(cold.low);
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold"
      style={{ background: `color-mix(in srgb, ${SIGNAL[tone]} 13%, white)`, color: SIGNAL[tone] }}
      title={`Lowest before 9 am, around ${clock(cold.at)}`}
    >
      <Thermometer size={12} /> {cold.low}°C tonight{coldLevel(cold.low) !== 'none' && coldLevel(cold.low) !== 'cold' ? `, ${coldLevel(cold.low)}` : ''}
    </span>
  );
}

export const chanceText = (c: number) => (c > 0.99 ? 'Over 99%' : c < 0.01 ? 'Under 1%' : `${Math.round(c * 100)}%`);

export const km = (n: number) => (n < 1 ? `${Math.round(n * 1000)} m` : `${n < 10 ? n.toFixed(1) : Math.round(n)} km`);

/**
 * Everything about one shelter: who runs it and how to reach them, how full it
 * was last night, what it has asked for, and how to get there.
 */
/**
 * "Tell the shelter you're coming": a ready WhatsApp message to the number
 * DUSIB lists for the shelter, so a bed can be kept. Only for mobile numbers,
 * which are the ones on WhatsApp.
 */
function HeadsUp({ name, phone, min }: { name: string; phone: string; min?: number }) {
  const [people, setPeople] = useState(1);
  const digits = phone.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  const eta = min ? (min <= 10 ? 10 : Math.round(min / 5) * 5) : null;
  const text = `Hello, a heads-up for ${name} night shelter tonight: ${people === 1 ? '1 person' : `${people} people`} coming${eta ? `, about ${eta} min away` : ''}. Is there space?`;
  return (
    <div className="mt-3 rounded-2xl border border-go/30 bg-go/5 p-3.5">
      <p className="font-semibold">Going there tonight?</p>
      <p className="text-sm text-muted">Tell the caretaker you're on the way, so beds can be kept.</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2" role="group" aria-label="People coming">
          <button type="button" onClick={() => setPeople((n) => Math.max(1, n - 1))} disabled={people <= 1} className="grid h-10 w-10 place-items-center rounded-full border border-line bg-card hover:border-ice disabled:opacity-40" aria-label="Fewer people">
            <Minus size={16} />
          </button>
          <span className="min-w-[4.5rem] text-center text-base font-semibold tabular-nums" aria-live="polite">
            {people === 1 ? '1 person' : `${people} people`}
          </span>
          <button type="button" onClick={() => setPeople((n) => Math.min(20, n + 1))} className="grid h-10 w-10 place-items-center rounded-full border border-line bg-card hover:border-ice" aria-label="More people">
            <Plus size={16} />
          </button>
        </div>
        <a
          href={`https://wa.me/91${digits}?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-go px-4 text-base font-semibold text-white hover:brightness-110"
        >
          <MessageCircle size={16} /> Tell them on WhatsApp
        </a>
      </div>
      <p className="mt-2 text-xs text-muted">"{text}"</p>
    </div>
  );
}

export function ShelterDetail({
  shelter,
  asks,
  cold,
  road,
  here,
  distance,
  onBack,
  actions,
  helpline,
  updated,
  dates,
}: {
  shelter: AnyShelter;
  asks: { id: string; kind: ItemKind; left: number }[];
  cold?: Cold;
  road?: Road;
  here?: { lat: number; lon: number; real: boolean };
  distance?: number;
  onBack?: () => void;
  actions?: ReactNode;
  helpline?: string;
  updated?: string | null;
  dates?: string[];
}) {
  const o = shelter.official;
  const count = o ? lastCount(o, dates) : null;
  // An old count says little about tonight: no odds from it.
  const stale = !!count && count.nightsBehind >= STALE_NIGHTS;
  // The longer record the shelter job keeps, when it has more than DUSIB's week: the last two weeks of it.
  const kept = useShelterNights(o?.code);
  const longer = kept && kept.length > (o?.nights?.filter((n) => n != null).length ?? 0) ? kept.slice(-14) : null;
  const series = longer ? longer.map((n) => n.guests) : o?.nights;
  const odds = o && !stale ? bedsTonight(o, cold?.low, series) : null;
  const nightDates = longer ? longer.map((n) => n.date) : dates?.length === o?.nights?.length ? dates : undefined;
  const who = o ? whoFor(o.purpose, o.name) : null;
  const TypeIcon = o?.type === 'TENT' ? Tent : Building2;

  return (
    <div className="reveal">
      {onBack && (
        <button type="button" onClick={onBack} className="-ml-1.5 mb-2 inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-sm text-muted hover:bg-frost hover:text-ink">
          <ChevronLeft size={17} /> Back
        </button>
      )}
      <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
        <TypeIcon size={15} className="text-ice" />
        <span>{o ? `${typeLabel(o.type)} night shelter, DUSIB no. ${o.code}${o.district ? `, ${o.district}` : ''}` : 'Shelter added by a volunteer'}</span>
      </p>
      <h2 className="board mt-1 text-3xl text-ink">{shelter.name}</h2>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {who && who !== 'general' && (
          <Pill>
            <Users size={12} /> {WHO_LABEL[who]}
          </Pill>
        )}
        <ColdPill cold={cold} />
        {distance != null && <Pill tone="muted">{road ? `${km(road.km)}, about ${road.min} min by road` : `${km(distance)} away`}{here && !here.real ? ' from the city centre' : ''}</Pill>}
      </div>
      {o?.located && o.located !== 'dusib' && o.located !== 'building' && (
        <p className="mt-2 flex items-start gap-1.5 text-sm text-muted">
          <MapPinned size={15} className="mt-0.5 shrink-0 text-ice" aria-hidden />
          {o.located === 'nearShelter'
            ? 'Placed next to the shelter its name refers to; DUSIB doesn’t publish its own spot.'
            : 'Approximate spot, worked out from the shelter’s name since DUSIB doesn’t publish it. Call ahead before going.'}
        </p>
      )}

      {o && (
        <div className="mt-4 rounded-2xl border border-line bg-card p-3.5">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="flex items-center gap-1.5 font-medium">
              <BedDouble size={15} className="text-ice" /> {o.capacity} beds
            </span>
            {odds ? (
              <b style={{ color: SIGNAL[odds.chance >= 0.8 ? 'safe' : odds.chance >= 0.4 ? 'tight' : 'missed'] }}>{chanceText(odds.chance)} chance of a bed tonight</b>
            ) : (
              <span className="text-muted">{stale ? 'Too old to judge tonight' : 'Occupancy not reported'}</span>
            )}
          </div>
          {o.nights && (
            <p className="mt-1 text-xs text-muted">
              {!count
                ? "DUSIB hasn't reported a count for this shelter this week."
                : count.nightsBehind === 0
                  ? `Last count: ${count.guests} guests on the night of ${count.date ? nightLabel(count.date) : 'the latest report'}.`
                  : `Not reported since ${count.date ? `the night of ${nightLabel(count.date)}` : `${count.nightsBehind + 1} nights ago`}, when ${count.guests} guests slept here.${stale ? ' Call before going.' : ''}`}
            </p>
          )}
          {series && series.some((n) => n != null) && (
            <div className="mt-2.5 flex h-10 items-end gap-1" role="img" aria-label={`Guests on each of the last ${series.length} nights`}>
              {series.map((n, i) => (
                <div
                  key={i}
                  className="flex flex-1 flex-col items-center justify-end"
                  title={`${nightDates?.[i] ? `${nightLabel(nightDates[i])}: ` : ''}${n == null ? 'not reported' : `${n} of ${o.capacity}`}`}
                >
                  <div
                    className="w-full rounded-t-[3px]"
                    style={{
                      height: `${n == null ? 4 : Math.max(6, Math.min(100, (n / Math.max(1, o.capacity)) * 100))}%`,
                      background: n == null ? 'var(--color-line)' : n / o.capacity > 0.9 ? SIGNAL.missed : n / o.capacity > 0.6 ? SIGNAL.tight : SIGNAL.safe,
                      opacity: i === series.length - 1 ? 1 : 0.65,
                    }}
                  />
                </div>
              ))}
            </div>
          )}
          {odds && (
            <p className="mt-1.5 text-xs text-muted">
              {odds.nights > 1 ? `Last ${odds.nights} nights: ${odds.low} to ${odds.high} guests` : `${o.lastNight} guests last night`}. Tonight about {odds.expected}
              {cold && cold.low <= 10 ? ', a few more than usual for the cold' : ''}, so about {odds.free} free.
            </p>
          )}
          {kept && longer && (
            <p className="mt-1 text-xs text-muted">
              DUSIB's report shows a week; Snowbear has kept {kept.length} nights here since{' '}
              {new Date(`${kept[0].date}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}.
            </p>
          )}
        </div>
      )}

      {asks.length > 0 ? (
        <div className="mt-3 rounded-2xl border border-stop/25 bg-stop/5 p-3.5">
          <p className="text-sm font-semibold text-stop">Asking for</p>
          <ul className="mt-1 space-y-0.5 text-base">
            {asks.map((a) => (
              <li key={a.id}>{plural(a.left, a.kind)}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted">No open request here. Blankets, jackets and mattresses in good condition are always accepted at government shelters.</p>
      )}

      {o?.agency && (
        <div className="mt-3 rounded-2xl border border-line bg-card p-3.5">
          <p className="text-xs text-muted">Run by</p>
          <p className="font-semibold">{o.agency}</p>
          {o.agencyPerson && <p className="text-sm text-muted">{o.agencyPerson}, for the agency</p>}
          {o.agencyPhone && (
            <a href={tel(o.agencyPhone)} className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-white px-3.5 text-base font-semibold text-ice-deep hover:border-ice">
              <Phone size={16} /> {o.agencyPhone.replace(/(\d{5})(\d{5})/, '$1 $2')}
            </a>
          )}
        </div>
      )}
      {o?.agencyPhone && <HeadsUp name={shelter.name} phone={o.agencyPhone} min={here?.real ? (road?.min ?? (distance != null ? Math.round((distance / 18) * 60) + 5 : undefined)) : undefined} />}
      {helpline && (
        <p className="mt-2 text-sm text-muted">
          Government shelter helpline, free and round the clock:{' '}
          <a href={tel(helpline)} className="font-semibold text-ice-deep underline">
            {helpline}
          </a>
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {actions}
        <a
          href={directionsTo(shelter, here?.real ? here : undefined)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-ice"
        >
          <Navigation size={16} /> Directions
        </a>
        {asks.length > 0 && (
          <a
            target="_blank"
            rel="noreferrer"
            href={`https://wa.me/?text=${encodeURIComponent(`${shelter.name} night shelter needs ${asks.map((a) => plural(a.left, a.kind)).join(', ')}${cold ? `. It drops to ${cold.low}°C tonight` : ''}. Can you help?`)}`}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-ice"
          >
            <Share2 size={16} /> Share
          </a>
        )}
      </div>
      {o && updated && <p className="mt-4 text-xs text-muted">Beds and contacts from DUSIB's public occupancy report, {updated}.</p>}
    </div>
  );
}
