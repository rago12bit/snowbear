// Reading an Indian Railways booking message, as IRCTC sends it by SMS
// ("PNR:2345678901,TRN:12560,DOJ:19-12-26,SL,NDLS-CNB,DP:16:55,...") or as
// copied from an e-ticket ("Train No./Name: 12560/SHIV GANGA EXP ... From:
// NEW DELHI (NDLS) To: KANPUR CENTRAL (CNB) ... Date of Journey: 19-Dec-2026").
// Only the train, the two stations and the day are read: the PNR, names,
// berths and fare are never kept.

export interface TicketLeg {
  trainNo: string;
  /** Station codes as the ticket gives them: where you board and where you get off. */
  from: string;
  to: string;
  /** The day you board, YYYY-MM-DD. */
  date: string;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "19-12-26", "19/12/2026", "19-Dec-2026" as YYYY-MM-DD, or null. */
function readDate(d: string, m: string, y: string): string | null {
  const month = /^\d+$/.test(m) ? Number(m) : MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1;
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  const day = Number(d);
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2010 && year <= 2100)) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** One booking's text: its train, stations and day, or null if any is missing. */
function readOne(text: string, isStation: (code: string) => boolean): TicketLeg | null {
  const train = text.match(/\b(?:TRN|TRAIN|Train\s*No\.?(?:\s*\/\s*Name)?)\s*[:.\-]?\s*(\d{5})\b/i)?.[1];
  const day = text.match(/\b(?:DOJ|Date\s*of\s*Journey|Journey\s*Date)\s*[:.\-]?\s*(\d{1,2})[-/. ]([A-Za-z]{3,9}|\d{1,2})[-/. ](\d{4}|\d{2})\b/i);
  const date = day ? readDate(day[1], day[2], day[3]) : null;
  // "NDLS-CNB" or "NDLS TO CNB" in the SMS; "(NDLS)" ... "(CNB)" on an e-ticket.
  let from: string | undefined;
  let to: string | undefined;
  for (const m of text.matchAll(/\b([A-Z]{2,5})\s*(?:-|\s(?:TO|to)\s)\s*([A-Z]{2,5})\b/g)) {
    if (isStation(m[1]) && isStation(m[2])) {
      [from, to] = [m[1], m[2]];
      break;
    }
  }
  if (!from) {
    const codes = [...text.matchAll(/\(([A-Z]{2,5})\)/g)].map((m) => m[1]).filter(isStation);
    if (codes.length >= 2) [from, to] = [codes[0], codes[1]];
  }
  // Boarding somewhere other than the ticket's start.
  const boarding = text.match(/\bBoarding\s*(?:at|point|station)?\s*[:.\-]?\s*(?:[A-Z .]+\()?([A-Z]{2,5})\b/i)?.[1]?.toUpperCase();
  if (boarding && isStation(boarding)) from = boarding;
  if (!train || !date || !from || !to || from === to) return null;
  return { trainNo: train, from, to, date };
}

/**
 * Every booking in a pasted text, in the order travelled. A journey with a
 * change is two bookings, so two messages pasted together read as both legs.
 * `isStation` says whether a code is a real station, so words like "SL" or
 * "RS" in the message aren't taken for one.
 */
export function readTicket(text: string, isStation: (code: string) => boolean): TicketLeg[] {
  const parts = text.split(/(?=\bPNR\s*(?:No\.?)?\s*[:\-]?\s*\d{10}\b)/i).filter((p) => p.trim());
  const legs = (parts.length ? parts : [text]).map((p) => readOne(p, isStation)).filter((l): l is TicketLeg => !!l);
  // The same booking pasted twice counts once.
  const unique = legs.filter((l, i) => legs.findIndex((x) => x.trainNo === l.trainNo && x.date === l.date && x.from === l.from) === i);
  // The first leg ends where the second begins.
  if (unique.length === 2 && unique[1].to === unique[0].from) unique.reverse();
  return unique.sort((a, b) => (a.date === b.date ? (a.to === b.from ? -1 : b.to === a.from ? 1 : 0) : a.date.localeCompare(b.date)));
}
