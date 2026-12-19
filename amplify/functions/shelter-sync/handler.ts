import { GeocodeCommand, GeoPlacesClient } from '@aws-sdk/client-geo-places';
import { DUSIB_REPORT, mergeNights, mergeReport, parseDetail, parseReport, placeByName, reportDates, toLookUp, type ShelterReport } from '../../../shared/dusib';
import { DELHI, type SearchHit } from '../../../shared/place';
import bundled from '../../../public/shelters.json';
import { dataClient, listAll, must, type DataClient } from '../data-client';

const AGENT = 'Mozilla/5.0 (night shelter map; daily occupancy refresh)';
const get = async (url: string) => {
  const res = await fetch(url, { headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.text();
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Amazon Location Service: an address search for shelters DUSIB gives no place for.
const geo = new GeoPlacesClient({});
const searchCache = new Map<string, Promise<SearchHit | undefined>>();
const search = (text: string) => {
  if (!searchCache.has(text)) {
    searchCache.set(
      text,
      geo
        .send(new GeocodeCommand({ QueryText: text, MaxResults: 1, BiasPosition: [DELHI.lon, DELHI.lat], Filter: { IncludeCountries: ['IND'] } }))
        .then((r) => r.ResultItems?.[0] as SearchHit | undefined)
        .catch(() => undefined),
    );
  }
  return searchCache.get(text)!;
};

/**
 * Refresh the night shelters from DUSIB's public occupancy report: last 7
 * nights, capacity and contacts for every shelter, and places for new ones.
 * The app reads the result; the copy bundled with the app is the fallback.
 */
export const handler = async (): Promise<{ shelters: number; reportUpdated: string | null; lookedUp: number; placedByName: number; searches: number; nightsKept: number }> => {
  const client = await dataClient();
  const { data: stored } = await client.models.ShelterReport.get({ id: 'latest' });
  const page = await get(DUSIB_REPORT);
  const { rows, updated } = parseReport(page);
  if (rows.length < 50) throw new Error(`report looks wrong: only ${rows.length} rows`);

  let base: ShelterReport;
  if (stored?.report) {
    base = (typeof stored.report === 'string' ? JSON.parse(stored.report) : stored.report) as ShelterReport;
  } else {
    // First run: start from the bundled copy. Its build already tried every
    // shelter's own page, so the ones it left out have no usable place.
    base = bundled as unknown as ShelterReport;
    const known = new Set(base.shelters.map((s) => s.code));
    base = { ...base, noPlace: rows.filter((r) => !known.has(r.code)).map((r) => r.code) };
  }

  // Look up a few new shelters per run, gently.
  const details = new Map<string, ReturnType<typeof parseDetail>>();
  for (const r of toLookUp(base, rows)) {
    try {
      details.set(r.code, parseDetail(await get(`${DUSIB_REPORT}ns-detail.php?nsid=${r.nsid}`), r.code));
    } catch {
      // Try again next run.
    }
    await sleep(400);
  }

  const merged = mergeReport(base, rows, updated, details);
  // Shelters in use that DUSIB gives no place for: placed from their names.
  const { report: next, placed, searches } = await placeByName(merged, rows, search);
  // Never replace a good list with a broken one.
  if (next.shelters.length < base.shelters.length * 0.6) throw new Error(`only ${next.shelters.length} shelters, was ${base.shelters.length}`);

  // Which night each of the seven counts is for, so the app can say so.
  const dates = reportDates(page);
  if (dates.length === 7) next.dates = dates;
  const record = { id: 'latest', report: JSON.stringify(next), reportUpdated: next.reportUpdated, built: next.built };
  if (stored) await must(client.models.ShelterReport.update(record), 'update shelter report');
  else await must(client.models.ShelterReport.create(record), 'create shelter report');
  const nightsKept = await keepNights(client, rows, dates);
  return { shelters: next.shelters.length, reportUpdated: next.reportUpdated, lookedUp: details.size, placedByName: placed, searches, nightsKept };
};

/** Fold the report's week into each shelter's longer record; write only what changed. */
async function keepNights(client: DataClient, rows: ReturnType<typeof parseReport>['rows'], dates: string[]): Promise<number> {
  if (dates.length !== 7) {
    console.error(`report dates look wrong: ${dates.join(', ')}`);
    return 0;
  }
  const kept = new Map(
    (
      await listAll(
        (nextToken) =>
          client.models.ShelterHistory.list({ nextToken, limit: 1000 }) as unknown as Promise<{ data: { code: string; nights: unknown }[]; nextToken?: string | null; errors?: unknown }>,
      )
    ).map((h) => [
      h.code,
      (typeof h.nights === 'string' ? JSON.parse(h.nights) : h.nights) as Record<string, number>,
    ]),
  );
  let written = 0;
  for (const r of rows) {
    const before = kept.get(r.code);
    const nights = mergeNights(before, dates, r.nights);
    const keys = Object.keys(nights);
    // Stored maps come back in any order; compare them sorted.
    if (!keys.length || (before && JSON.stringify(nights) === JSON.stringify(mergeNights(before, [], [])))) continue;
    const record = { code: r.code, nights: JSON.stringify(nights), first: keys[0], last: keys[keys.length - 1] };
    try {
      await must(before ? client.models.ShelterHistory.update(record) : client.models.ShelterHistory.create(record), `keep nights for ${r.code}`);
      written++;
    } catch (err) {
      console.error(err);
    }
  }
  return written;
};
