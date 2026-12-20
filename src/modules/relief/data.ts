// Everything the Blanket Run reads: the government's night shelters (a public
// snapshot), and the drives people run here (collection points, requests,
// donations), plus where you are.

import { bedOdds } from '../../../shared/relief';
import { useCallback, useEffect, useRef, useState } from 'react';
import { client, localMode, type Model } from '../../lib/amplify';
import { save, saved, type LiveStatus } from '../../lib/live';
import type { ItemKind } from '../../../shared/relief';

export type Point = Model<'CollectionPoint'>;
export type Shelter = Model<'Shelter'>;
export type Need = Model<'Need'>;
export type Bundle = Model<'Bundle'>;

/** A night shelter run under the Delhi Urban Shelter Improvement Board. */
export interface OfficialShelter {
  id: string;
  code: string;
  name: string;
  type: string;
  purpose: string | null;
  district: string | null;
  capacity: number;
  lastNight: number | null;
  /** Guests on each of the last 7 nights, oldest first. */
  nights?: (number | null)[];
  cluster: string | null;
  agency: string | null;
  agencyPerson: string | null;
  agencyPhone: string | null;
  lat: number;
  lon: number;
  /** How its place is known: absent or 'dusib' from its own DUSIB page; otherwise worked out from its name. */
  located?: 'dusib' | 'building' | 'nearShelter' | 'landmark' | 'search';
}

export interface OfficialData {
  source: string;
  reportUpdated: string | null;
  /** The nights the seven counts are for, oldest first (YYYY-MM-DD). */
  dates?: string[];
  helpline: { tollFree: string; whatsapp: string; controlRoom: string[] };
  shelters: OfficialShelter[];
}

/** A shelter on the map, whether from the government list or added by someone here. */
export interface AnyShelter {
  id: string;
  name: string;
  lat: number;
  lon: number;
  official?: OfficialShelter;
  /** Set for shelters someone added here. */
  own?: Shelter;
}

let official: Promise<OfficialData | null> | null = null;

export function useOfficialShelters() {
  const [data, setData] = useState<OfficialData | null>(null);
  useEffect(() => {
    // Signed in: the copy the backend refreshes from DUSIB through the day.
    // The sample day, or if that isn't there yet: the copy bundled with the app.
    const bundled = () =>
      fetch('/shelters.json')
        .then((r) => (r.ok ? (r.json() as Promise<OfficialData>) : null))
        .catch(() => null);
    official ??= localMode
      ? bundled()
      : client.models.ShelterReport.get({ id: 'latest' })
          .then(({ data }) => {
            if (!data?.report) return bundled();
            const report = (typeof data.report === 'string' ? JSON.parse(data.report) : data.report) as OfficialData;
            return report.shelters?.length ? report : bundled();
          })
          .catch(() => bundled());
    let alive = true;
    void official.then((d) => alive && setData(d));
    return () => {
      alive = false;
    };
  }, []);
  return data;
}

// Claims run through a custom mutation, which doesn't fire model subscriptions,
// so this polls instead of using observeQuery.
export function useReliefData() {
  const [state, setState] = useState({ points: [] as Point[], shelters: [] as Shelter[], needs: [] as Need[], bundles: [] as Bundle[] });
  // Whether the lists have loaded, so a failed load never reads as "no requests".
  const [status, setStatus] = useState<LiveStatus>('loading');
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const loaded = useRef(false);
  const reload = useCallback(async () => {
    try {
      const [p, s, n, b] = await Promise.all([
        client.models.CollectionPoint.list({ limit: 500 }),
        client.models.Shelter.list({ limit: 500 }),
        client.models.Need.list({ limit: 500 }),
        client.models.Bundle.list({ limit: 1000 }),
      ]);
      if ([p, s, n, b].some((r) => r.errors?.length)) throw new Error('lists failed');
      const next = { points: p.data, shelters: s.data, needs: n.data, bundles: b.data };
      setState(next);
      setSavedAt(null);
      save('relief', next);
      loaded.current = true;
      setStatus('ready');
    } catch {
      if (loaded.current) return;
      // No connection: the last good copy, if there is one.
      const copy = saved<typeof state>('relief');
      if (copy) {
        setState(copy.items);
        setSavedAt(copy.at);
      }
      setStatus('offline');
    }
  }, []);
  useEffect(() => {
    void reload();
    const t = setInterval(reload, 10_000);
    return () => clearInterval(t);
  }, [reload]);
  return { ...state, reload, status, savedAt };
}

export type Here = { lat: number; lon: number; real: boolean };
// Connaught Place, until the browser says otherwise.
const CITY_CENTRE: Here = { lat: 28.6315, lon: 77.2167, real: false };

/** Where you are, if you allow it; the city centre if not. */
export function useHere() {
  const [here, setHere] = useState<Here>(CITY_CENTRE);
  const [state, setState] = useState<'idle' | 'asking' | 'found' | 'denied'>('idle');
  const ask = useCallback(() => {
    if (!navigator.geolocation) return setState('denied');
    setState('asking');
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setHere({ lat: p.coords.latitude, lon: p.coords.longitude, real: true });
        setState('found');
      },
      () => setState('denied'),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  }, []);
  // Ask quietly once if permission was already given before.
  useEffect(() => {
    navigator.permissions
      ?.query({ name: 'geolocation' as PermissionName })
      .then((p) => p.state === 'granted' && ask())
      .catch(() => undefined);
  }, [ask]);
  return { here, state, ask };
}

export const KINDS: ItemKind[] = ['blanket', 'jacket', 'sweater', 'socks', 'cap', 'mattress', 'durrie', 'other'];
export const KIND_LABEL: Record<ItemKind, string> = { blanket: 'Blankets', jacket: 'Jackets', sweater: 'Sweaters', socks: 'Socks', cap: 'Caps', mattress: 'Mattresses', durrie: 'Durries', other: 'Other' };

const WORDS: Record<string, [string, string]> = {
  socks: ['pair of socks', 'pairs of socks'],
  mattress: ['mattress', 'mattresses'],
  durrie: ['durrie', 'durries'],
  other: ['item', 'items'],
};
/** The word for n of a kind: "1 mattress", "3 pairs of socks". */
export const kindWord = (n: number, kind: string) => (WORDS[kind] ?? [kind, `${kind}s`])[n === 1 ? 0 : 1];
export const plural = (n: number, kind: string) => `${n} ${kindWord(n, kind)}`;

/** Beds that were empty last night, a fair guess at tonight. */
/** Chance of a bed tonight from the last nights and tonight's low. */
export const bedsTonight = (s: OfficialShelter, low?: number, nights?: (number | null)[]) => bedOdds(s.capacity, nights ?? s.nights, s.lastNight, low);

/** A night, as "17 Dec". */
export const nightLabel = (date: string) => new Date(`${date}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/**
 * A shelter's latest count and the night it's for, and how many of the
 * report's nights have passed since (0: the newest night in the report).
 * A night DUSIB didn't report is unknown, never zero.
 */
export function lastCount(s: OfficialShelter, dates?: string[]): { guests: number; date: string | null; nightsBehind: number } | null {
  const nights = s.nights ?? [];
  const i = nights.map((n) => n != null).lastIndexOf(true);
  if (i < 0) return null;
  return { guests: nights[i]!, date: dates?.length === nights.length ? dates[i] : null, nightsBehind: nights.length - 1 - i };
}
/** A count this many report nights old no longer says much about tonight. */
export const STALE_NIGHTS = 2;

/**
 * Every night the shelter job has kept for a shelter, by date, when it's
 * more than DUSIB's own week. Not on the sample day.
 */
export function useShelterNights(code?: string | null) {
  const [nights, setNights] = useState<{ date: string; guests: number }[] | null>(null);
  useEffect(() => {
    setNights(null);
    if (!code || localMode) return;
    let alive = true;
    client.models.ShelterHistory.get({ code })
      .then(({ data }) => {
        if (!alive || !data?.nights) return;
        const kept = (typeof data.nights === 'string' ? JSON.parse(data.nights) : data.nights) as Record<string, number>;
        setNights(
          Object.entries(kept)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, guests]) => ({ date, guests })),
        );
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [code]);
  return nights;
}

const TYPE_LABEL: Record<string, string> = {
  'RCC BUILDING': 'Building',
  'PORTA CABIN': 'Porta cabin',
  'SPECIAL DRIVE': 'Special drive',
  'TEMPORARY BUILDING': 'Temporary building',
  TENT: 'Winter tent',
};
export const typeLabel = (t: string) => TYPE_LABEL[t] ?? t;

/** Who a shelter takes, in plain words, from DUSIB's purpose field. */
export function whoFor(purpose: string | null, name: string): 'women' | 'families' | 'men' | 'special' | 'general' {
  const p = `${purpose ?? ''} ${name}`.toLowerCase();
  if (/women|ladies|female|mahila/.test(p)) return 'women';
  if (/family|families|child/.test(p)) return 'families';
  if (/drug|de-?addiction|handicap|disab|special|recovery|tb|patient/.test(p)) return 'special';
  if (/\bmen\b|male/.test(p)) return 'men';
  return 'general';
}
/** What a shelter's bed list can be filtered by, from DUSIB's purpose field and the shelter's name. */
export type BedTag = 'women' | 'families' | 'children' | 'recovery' | 'hospital' | 'disabled';
export function bedTags(purpose: string | null, name: string): BedTag[] {
  const p = `${purpose ?? ''} ${name}`.toLowerCase();
  const tags: BedTag[] = [];
  const who = whoFor(purpose, name);
  if (who === 'women' || who === 'families') tags.push(who);
  if (/child/.test(p)) tags.push('children');
  // DUSIB's recovery shelters take people discharged from hospital with nowhere to go.
  if (/recovery/.test(p)) tags.push('recovery');
  // Tents at hospital gates, mostly for patients' families from out of town.
  if (/hospital|aiims/.test(p) && !/opp\.? .*hospital \(women\)/.test(p)) tags.push('hospital');
  if (/disab|handicap/.test(p)) tags.push('disabled');
  return tags;
}

/** Who the clothes in an ask are for. */
export type Size = 'adult' | 'women' | 'child';
export const SIZE_LABEL: Record<Size, string> = { adult: 'Adult', women: "Women's", child: 'Child' };

export const WHO_LABEL = { women: 'Women', families: 'Families and children', men: 'Men', special: 'Special care', general: 'Everyone' } as const;

export const tel = (n: string) => `tel:${n.replace(/[^\d+]/g, '')}`;
export const directionsTo = (to: { lat: number; lon: number }, from?: { lat: number; lon: number }) =>
  `https://www.google.com/maps/dir/?api=1${from ? `&origin=${from.lat},${from.lon}` : ''}&destination=${to.lat},${to.lon}`;
