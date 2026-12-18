// Reading the Delhi Urban Shelter Improvement Board's public occupancy report
// (https://www.delhishelterboard.in/occupancy-report/): the same parsing as
// scripts/build-shelters.py, so a scheduled job can keep the shelters current.

export const DUSIB_REPORT = 'https://www.delhishelterboard.in/occupancy-report/';

export interface ReportRow {
  nsid: number;
  code: string;
  name: string;
  type: string;
  capacity: number;
  lastNight: number | null;
  /** Guests on each of the last 7 nights, oldest first. */
  nights: (number | null)[];
  cluster: string | null;
  agency: string | null;
  agencyPerson: string | null;
  agencyPhone: string | null;
}

export interface OfficialShelterRecord extends Omit<ReportRow, 'nsid'> {
  id: string;
  purpose: string | null;
  district: string | null;
  lat: number;
  lon: number;
}

export interface ShelterReport {
  source: string;
  reportUpdated: string | null;
  built: string;
  helpline: { tollFree: string; whatsapp: string; controlRoom: string[] };
  shelters: OfficialShelterRecord[];
  /** Codes whose own page gives no usable place, so they aren't looked up again. */
  noPlace?: string[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
const unescape = (s: string) =>
  s.replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e.toLowerCase()] ?? m;
  });
export const text = (s: string) => unescape(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const titleCase = (s: string) => {
  const t = s.trim().replace(/\.+$/, '').trim();
  return t === t.toUpperCase() && /[A-Z]/.test(t) ? t.toLowerCase().replace(/(^|[^a-z])([a-z])/g, (_, p, c) => p + c.toUpperCase()) : t;
};

const TYPES = ['RCC BUILDING', 'PORTA CABIN', 'SPECIAL DRIVE', 'TEMPORARY BUILDING', 'TENT', 'Summer Shelters'];
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every winter shelter in the report, with its last 7 nights. */
export function parseReport(report: string): { rows: ReportRow[]; updated: string | null } {
  const marks = TYPES.flatMap((t) => [...report.matchAll(new RegExp(`>\\s*${escapeRe(t)}\\s*<`, 'g'))].map((m) => [m.index!, t] as const)).sort((a, b) => a[0] - b[0]);
  const typeAt = (pos: number) => marks.filter(([at]) => at < pos).at(-1)?.[1] ?? '';

  const starts = [...report.matchAll(/<tr style="background:#(?:EEFFFF|FFFFEE)">/g)].map((m) => m.index!);
  const rows: ReportRow[] = [];
  starts.forEach((start, k) => {
    const end = k + 1 < starts.length ? starts[k + 1] : report.indexOf('</table>', report.lastIndexOf('View more details'));
    let row = report.slice(start, end);
    const more = row.indexOf('View more details');
    if (more > 0) row = row.slice(0, row.indexOf('</tr>', more));
    const sid = row.match(/ns-detail\.php\?nsid=(\d+)/);
    if (!sid || typeAt(start) === 'Summer Shelters') return;
    const cells = [...row.replace(/<div id="sp\d+"[\s\S]*?View more details<\/a>[^<]*<\/div>/g, '').matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    const nameMatch = row.match(/spop\(\d+\)">([\s\S]*?)<\/a>/);
    if (!nameMatch || cells.length < 5) return;
    const nums = cells.slice(4).map(text);
    const nights = nums.filter((_, i) => i % 2 === 1).slice(0, 7).map((n) => (/^\d+$/.test(n) ? Number(n) : null));
    const lastNight = [...nights].reverse().find((n) => n !== null) ?? null;
    const popup = row.match(/<div id="sp\d+"[\s\S]*?<\/table>/)?.[0];
    let cluster: string | null = null;
    let agency: string | null = null;
    let person: string | null = null;
    let phone: string | null = null;
    if (popup) {
      const c = popup.match(/Group\s*:\s*&nbsp;\s*([^<]+)/);
      cluster = c ? text(c[1]) : null;
      const a = popup.match(/<td[^>]*>Agency<\/td><td[^>]*>([\s\S]*?)<\/td><td[^>]*>([\s\S]*?)<\/td><td[^>]*>([\s\S]*?)<\/td>/);
      if (a) {
        agency = text(a[1]) || null;
        person = text(a[2]) || null;
        phone = text(a[3]).replace(/\D/g, '') || null;
      }
    }
    rows.push({
      nsid: Number(sid[1]),
      code: text(cells[1]),
      name: titleCase(text(nameMatch[1])),
      type: typeAt(start),
      capacity: Number(text(cells[3])) || 0,
      lastNight,
      nights,
      cluster,
      agency,
      agencyPerson: person,
      agencyPhone: phone && phone.length >= 10 && !/^0+$/.test(phone) ? phone : null,
    });
  });
  const updated = report.match(/Report Last Updated on\s+([^<]+)/);
  return { rows, updated: updated ? text(updated[1]) : null };
}

/** A shelter's own page: where it is and what it's for. Null if the page isn't usable. */
export function parseDetail(page: string, code: string): { lat: number; lon: number; purpose: string | null; district: string | null; active: boolean } | null {
  const la = page.match(/var lat\s*=\s*([\d.]+)/);
  const ln = page.match(/var lng\s*=\s*([\d.]+)/);
  if (!la || !ln) return null;
  let lat = Number(la[1]);
  let lon = Number(ln[1]);
  if (lat > lon) [lat, lon] = [lon, lat];
  if (!(lat > 28.3 && lat < 29.0 && lon > 76.8 && lon < 77.5)) return null;
  const detail = text(page);
  const pageCode = detail.match(/NS Code (\d+)/);
  if (!pageCode || pageCode[1] !== code) return null;
  const purpose = detail.match(/Purpose (.*?) Area\/Build/);
  const status = detail.match(/Status (\w+)/);
  const district = detail.match(/Revenue Dist Name (.*?) Revenue Dist Person/);
  return {
    lat: Math.round(lat * 1e5) / 1e5,
    lon: Math.round(lon * 1e5) / 1e5,
    purpose: purpose ? purpose[1].trim() : null,
    district: district && district[1].trim() ? district[1].trim() : null,
    active: !status || status[1].toLowerCase() === 'active',
  };
}

/**
 * Today's report merged onto what's known: occupancy, capacity and contacts
 * from the report; place and purpose from before, or from `details` for
 * shelters not seen yet. Shelters that left the report are dropped.
 */
export function mergeReport(
  base: ShelterReport,
  rows: ReportRow[],
  updated: string | null,
  details: Map<string, ReturnType<typeof parseDetail>>,
  now = new Date(),
): ShelterReport {
  const known = new Map(base.shelters.map((s) => [s.code, s]));
  const shelters: OfficialShelterRecord[] = [];
  for (const { nsid: _nsid, ...r } of rows) {
    const before = known.get(r.code);
    if (before) {
      shelters.push({ ...before, ...r, name: before.name });
      continue;
    }
    const d = details.get(r.code);
    if (!d) continue;
    if (!d.active && !r.lastNight) continue;
    shelters.push({ id: `dusib-${r.code}`, ...r, purpose: d.purpose, district: d.district, lat: d.lat, lon: d.lon });
  }
  const noPlace = new Set(base.noPlace ?? []);
  for (const [code, d] of details) if (!d) noPlace.add(code);
  return { ...base, reportUpdated: updated ?? base.reportUpdated, built: now.toISOString().slice(0, 16) + 'Z', shelters, noPlace: [...noPlace].sort() };
}

/** Shelters in today's report worth looking up: new to us, not known to lack a place. */
export function toLookUp(base: ShelterReport, rows: ReportRow[], limit = 10): ReportRow[] {
  const known = new Set(base.shelters.map((s) => s.code));
  const noPlace = new Set(base.noPlace ?? []);
  return rows.filter((r) => !known.has(r.code) && !noPlace.has(r.code)).slice(0, limit);
}
