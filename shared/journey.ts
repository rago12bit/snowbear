// Small things a rider needs around a late train: the full-fare refund rule,
// a calendar entry with an alarm, and when to leave to meet someone.

const MIN = 60_000;

/**
 * Indian Railways refunds the full fare when a train runs more than three
 * hours late and the passenger doesn't travel, if a TDR is filed before the
 * train actually leaves. True while that's still possible.
 */
export function refundOpen(leg: { scheduledDep: string; delayMin?: number | null }, nowMs = Date.now()): boolean {
  const late = leg.delayMin ?? 0;
  if (late <= 180) return false;
  return nowMs < Date.parse(leg.scheduledDep) + late * MIN;
}

/** IRCTC, where a TDR is filed (My Account, then My Transactions, then File TDR). */
export const TDR_URL = 'https://www.irctc.co.in/';

const icsTime = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/[,;]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');

/** A calendar file for one train, with an alarm `alarmMin` before it gets in. */
export function journeyIcs(e: { uid: string; title: string; startMs: number; endMs: number; where: string; note: string; alarmMin?: number }, nowMs = Date.now()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Snowbear//Journey//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${e.uid}`,
    `DTSTAMP:${icsTime(nowMs)}`,
    `DTSTART:${icsTime(e.startMs)}`,
    `DTEND:${icsTime(Math.max(e.endMs, e.startMs + MIN))}`,
    `SUMMARY:${icsText(e.title)}`,
    `LOCATION:${icsText(e.where)}`,
    `DESCRIPTION:${icsText(e.note)}`,
    ...(e.alarmMin
      ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(`${e.alarmMin} min to ${e.where}`)}`, `TRIGGER;RELATED=END:-PT${e.alarmMin}M`, 'END:VALARM']
      : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.join('\r\n') + '\r\n';
}

/** When to leave to be at the station `spareMin` before the train is likely in. */
export const leaveAt = (arrivalMs: number, roadMin: number, spareMin = 10) => arrivalMs - (roadMin + spareMin) * MIN;

/**
 * How late a train ran on each recent night, from riders' reports: the
 * latest figure reported each day (India time), newest night first.
 */
export function nightsFromReports(reports: { delayMin: number; reportedAt: string }[], nowMs = Date.now(), nights = 7): { date: string; delayMin: number; reports: number }[] {
  const byDay = new Map<string, { delayMin: number; at: number; reports: number }>();
  for (const r of reports) {
    const at = Date.parse(r.reportedAt);
    if (!(at <= nowMs) || nowMs - at > nights * 86_400_000) continue;
    const day = new Date(at + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const cur = byDay.get(day);
    if (!cur) byDay.set(day, { delayMin: r.delayMin, at, reports: 1 });
    else byDay.set(day, { delayMin: at > cur.at ? r.delayMin : cur.delayMin, at: Math.max(at, cur.at), reports: cur.reports + 1 });
  }
  return [...byDay.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([date, v]) => ({ date, delayMin: v.delayMin, reports: v.reports }));
}

/** Big stations need a longer change: foot overbridges, far platforms, crowds. */
export function suggestedChangeMin(station: string): number | null {
  if (/\b(new delhi|anand vihar|hazrat nizamuddin|old delhi|delhi jn|howrah|sealdah|mumbai cst|chhatrapati shivaji|lokmanya tilak|chennai central|ksr bengaluru|secunderabad|kanpur central|lucknow|prayagraj jn|patna jn|pt\.? deen dayal upadhyaya)\b/i.test(station)) return 30;
  if (/\b(jn|junction|central|cantt|terminus)\b/i.test(station)) return 20;
  return null;
}
