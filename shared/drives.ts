// When a collection drive takes clothes in. Times are India time.

/** Days are 0 (Sunday) to 6; open and close are "HH:MM", 24-hour. */
export interface DriveHours {
  days: number[];
  open: string;
  close: string;
}

const IST_MS = 5.5 * 3_600_000;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
};

export function isDriveHours(x: unknown): x is DriveHours {
  const h = x as DriveHours;
  return !!h && Array.isArray(h.days) && h.days.length > 0 && /^\d{1,2}:\d{2}$/.test(h.open ?? '') && /^\d{1,2}:\d{2}$/.test(h.close ?? '') && toMin(h.open) < toMin(h.close);
}

/** "10 AM", "5:30 PM". */
export function clock12(hhmm: string): string {
  const m = toMin(hhmm);
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "Sat–Sun", "Mon–Fri", "Every day", "Mon, Wed, Fri". */
export function daysText(days: number[]): string {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length === 7) return 'Every day';
  if (d.join() === '1,2,3,4,5') return 'Mon–Fri';
  if (d.join() === '0,6') return 'Sat–Sun';
  return d.map((x) => DAY_NAMES[x]).join(', ');
}

export const hoursText = (h: DriveHours) => `${daysText(h.days)}, ${clock12(h.open)} to ${clock12(h.close)}`;

/** Open now, and if not, when it next opens. */
export function openState(h: DriveHours, nowMs = Date.now()): { open: boolean; text: string } {
  const ist = new Date(nowMs + IST_MS);
  const day = ist.getUTCDay();
  const min = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const [o, c] = [toMin(h.open), toMin(h.close)];
  if (h.days.includes(day) && min >= o && min < c) return { open: true, text: `Open now, until ${clock12(h.close)}` };
  for (let k = 0; k < 8; k++) {
    const d = (day + k) % 7;
    if (!h.days.includes(d)) continue;
    if (k === 0 && min >= o) continue;
    const when = k === 0 ? 'today' : k === 1 ? 'tomorrow' : DAY_NAMES[d];
    return { open: false, text: `Closed, opens ${when} at ${clock12(h.open)}` };
  }
  return { open: false, text: 'Closed' };
}
