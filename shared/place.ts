// Finding a place for a DUSIB shelter whose own page gives none, from its
// name: another floor of a building already placed, the shelter the name
// points to ("near NS 223"), or an address search.

export type Located = 'dusib' | 'building' | 'nearShelter' | 'landmark' | 'search';

const FLOOR = /\b(?:double storey at\s+)?(?:(?:ground|first|second|third|fourth|1st|2nd|3rd|4th|basement)(?:\s*(?:&|and)\s*(?:ground|first|second|third|basement))?\s+floor|basement)\b/gi;

/** The building a shelter is in, without floor, unit or family markers, so floors of one building match. */
export function buildingKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(FLOOR, ' ')
    .replace(/\bfor (?:men|women|family|families)\b/g, ' ')
    .replace(/\bsec\b\.?/g, 'sector')
    .replace(/\b(?:porta\s*cabin|pota\s*cabin|tent)\s*(?:no\.?\s*)?-?\s*\d+\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    // Unit numbers ("Mill-1", "Mill-2") go; sector, block and gate numbers are part of the place.
    .replace(/(?<!\b(?:sector|block|phase|pocket|no|gate))(?:\s+\d+)+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const SPLIT = /\b(?:near|opposite|opp\.?|behind|under|outside)\b/i;

/** The landmark a shelter is named after: "AIIMS" in "AIIMS near Gate No.3". */
export function landmarkKey(name: string): string {
  return buildingKey(name.split(SPLIT)[0]);
}

/** Parts of a name too generic to search for on their own ("Girl School", "Petrol Pump"). */
const GENERIC = new Set(
  'flyover gate no bus stop stand metro station side footover bridge school girl girls boys petrol pump park temple mandir hospital road market parking chowk the of'.split(' '),
);
const generic = (part: string) => part.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3 && !GENERIC.has(w)).length === 0;

/** The shelter code a name points to, as in "near NS 223" or "NS-72". */
export function pointsTo(name: string): string | null {
  const m = name.match(/\bNS\s*[-.]?\s*(\d{1,3})\b/i);
  return m ? m[1].padStart(3, '0') : null;
}

/** What to search for: the name as an address, without unit numbers and shelter jargon. */
export function searchText(name: string): string {
  const t = name
    .replace(/\([^)]*\)/g, ' ')
    .replace(FLOOR, ' ')
    .replace(/\b(?:porta\s*cabin|pota\s*cabin|tent)\s*(?:no\.?\s*)?-?\s*\d+\s*,?/gi, ' ')
    .replace(/\b(?:near|behind)?\s*NS\s*[-.]?\s*\d{1,3}\b/gi, ' ')
    .replace(/\bhanger\b/gi, ' ')
    // Unit numbers go ("Okhla Mandi-2"); sector, block and gate numbers stay.
    .replace(/\b([a-z]+)[-\s]+\d{1,2}\b/gi, (m, w: string) => (/^(?:sector|sec|block|phase|pocket|no|gate)$/i.test(w) ? m : w))
    .replace(/[\s,-]+$/g, '')
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${t}, Delhi`;
}

/**
 * Searches to try in turn: the whole name, then each side of "near",
 * "opposite" or "behind", since long names often only match by one landmark.
 */
export function searchTexts(name: string): string[] {
  const whole = searchText(name);
  const split = whole.replace(/, Delhi$/, '').split(SPLIT);
  if (split.length < 2) return [whole];
  const parts = split.map((x) => x.replace(/^[\s,.-]+|[\s,.-]+$/g, '')).filter((x) => x.length >= 4 && !generic(x));
  return [...new Set([whole, ...parts.map((x) => `${x}, Delhi`)])];
}

export const DELHI = { lat: 28.6315, lon: 77.2167 };
const inDelhi = (lat: number, lon: number) => lat > 28.4 && lat < 28.9 && lon > 76.83 && lon < 77.35;

/** Straight-line distance in km; fine at city scale. */
export function kmBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  return 6371 * Math.hypot(x, (b.lat - a.lat) * r);
}

/**
 * DUSIB groups shelters into area clusters. A search result further than this
 * from every placed shelter in the same cluster is a same-named place
 * elsewhere in the city (a footbridge in Narela for one at AIIMS), not this shelter.
 */
export const MAX_FROM_CLUSTER_KM = 3;

/** One result from Amazon Location's geocoder, as much as is used here. */
export interface SearchHit {
  PlaceType?: string;
  Title?: string;
  Position?: number[];
  Address?: { Region?: { Code?: string }; Label?: string };
  MatchScores?: { Overall?: number };
}

/** Kinds of result too coarse to stand for one shelter. */
const TOO_BROAD = new Set(['Country', 'Region', 'SubRegion', 'Locality']);

/**
 * A search result good enough to put a shelter on the map, or null.
 * `clusterMates` are the placed shelters in the same DUSIB cluster.
 */
export function acceptHit(hit: SearchHit | undefined, clusterMates: { lat: number; lon: number }[] = []): { lat: number; lon: number } | null {
  if (!hit?.Position || hit.Position.length < 2) return null;
  const [lon, lat] = hit.Position;
  if (!inDelhi(lat, lon)) return null;
  if (hit.PlaceType && TOO_BROAD.has(hit.PlaceType)) return null;
  if ((hit.MatchScores?.Overall ?? 1) < 0.5) return null;
  if (clusterMates.length && !clusterMates.some((m) => kmBetween(m, { lat, lon }) <= MAX_FROM_CLUSTER_KM)) return null;
  return { lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5 };
}

/**
 * Place a shelter from what's known without a search: the same building, the
 * shelter its name points to, or a shelter in the same cluster named after the
 * same landmark. Null when only a search could tell.
 */
export function placeFromKnown(
  name: string,
  cluster: string | null,
  placed: { code: string; name: string; cluster: string | null; lat: number; lon: number; located?: Located }[],
): { lat: number; lon: number; located: Located } | null {
  // A place copied from a shelter that was itself only approximately placed stays approximate.
  const from = (p: (typeof placed)[number], how: Located) => ({
    lat: p.lat,
    lon: p.lon,
    located: p.located && p.located !== 'dusib' && p.located !== 'building' ? p.located : how,
  });
  const key = buildingKey(name);
  const same = key ? placed.find((p) => buildingKey(p.name) === key) : undefined;
  if (same) return from(same, 'building');
  const ref = pointsTo(name);
  const near = ref ? placed.find((p) => p.code === ref) : undefined;
  if (near) return from(near, 'nearShelter');
  if (!cluster) return null;
  // Same landmark in the same cluster: exactly, or the longest known landmark the name starts with ("AIIMS …").
  const mark = landmarkKey(name);
  let best: (typeof placed)[number] | undefined;
  let bestLen = 0;
  for (const p of placed) {
    if (p.cluster !== cluster) continue;
    const k = landmarkKey(p.name);
    if (k.length < 4) continue;
    const len = k === mark ? Infinity : mark.startsWith(k + ' ') ? k.length : 0;
    if (len > bestLen) [best, bestLen] = [p, len];
  }
  return best ? from(best, 'landmark') : null;
}
