// What Ask Snowbear may answer from: the app's own verdicts, in plain
// sentences. Today and the home screen's bear build them the same way.

import type { ConnectionAssessment } from '../../../shared/fog';
import type { CrowdDelay } from '../../../shared/crowd';
import { fogLevel, type AirForecast } from '../../../shared/forecast';
import type { GroundAssessment } from '../../../shared/air';
import { remainingNeed, type ItemKind } from '../../../shared/relief';
import type { Fact } from '../../../shared/assistant';
import type { Model } from '../../lib/amplify';
import { tripVerdict } from '../fog/FogPage';
import { toInput } from '../fog/tripInput';
import { airVerdict, istClock } from '../air/bands';
import { KIND_LABEL } from '../relief/data';

type Trip = Model<'Trip'>;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
type Leg = ReturnType<typeof toInput>['first'];

export interface Relief {
  points: Model<'CollectionPoint'>[];
  shelters: Model<'Shelter'>[];
  needs: Model<'Need'>[];
  bundles: Model<'Bundle'>[];
}

export function dayFacts({
  now,
  journeys,
  crowd,
  foggiest,
  ranked,
  relief,
  shelterNames,
}: {
  now: Date;
  journeys: { trip: Trip; live: ConnectionAssessment }[];
  crowd?: (leg: Leg) => CrowdDelay | null;
  /** The foggiest station on the user's routes right now, when known. */
  foggiest?: { name: string; vis: number } | null;
  ranked: { g: Model<'Ground'>; assessment: GroundAssessment; forecast: AirForecast | null }[];
  relief: Relief;
  /** Official shelters, so requests can be named. */
  shelterNames: { id: string; name: string }[];
}): Fact[] {
  const facts: Fact[] = [];
  facts.push({ topic: 'day', text: `It is ${istClock(now.toISOString())} on ${now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}` });
  for (const { trip, live } of journeys) {
    const v = tripVerdict(trip, live);
    const what = trip.second
      ? `Your journey on ${trip.first.trainNo} from ${trip.first.from} to ${trip.first.to}, changing to ${trip.second.trainNo} for ${trip.second.to}`
      : `Your train ${trip.first.trainNo} from ${trip.first.from} to ${trip.first.to}`;
    facts.push({ topic: 'trains', text: `${what}: ${v.title}. ${cap(v.sub)}` });
    if (trip.first.delayMin) facts.push({ topic: 'trains', text: `${trip.first.trainNo} is running ${trip.first.delayMin} min late` });
    if (!crowd) continue;
    for (const leg of [toInput(trip).first, ...(trip.second ? [toInput(trip).second!] : [])]) {
      const c = crowd(leg);
      if (!c) continue;
      const ago = Math.max(1, Math.round((now.getTime() - Date.parse(c.reportedAt)) / 60_000));
      const late = c.delayMin ? `${c.delayMin} min late` : 'on time';
      facts.push({
        topic: 'trains',
        text:
          c.riders === 1
            ? `1 other rider on ${leg.trainNo} reported it ${late}, ${ago} min ago`
            : `${c.agree} of ${c.riders} other riders on ${leg.trainNo} agree it is about ${late}, newest report ${ago} min ago${c.onboard ? `; ${c.onboard} placed on the line by their phone` : ''}`,
      });
    }
  }
  if (foggiest) {
    const level = fogLevel(foggiest.vis);
    facts.push({
      topic: 'trains',
      text: level === 'none' ? 'No fog along your route right now' : `Fog now: ${level} at ${foggiest.name}, ${Math.round(foggiest.vis)} m visibility`,
    });
  }
  for (const r of ranked) {
    const v = airVerdict(r.assessment, r.forecast);
    facts.push({ topic: 'air', text: `${r.g.name}: ${v.title}. ${cap(v.sub)}` });
  }
  const plainBundles = relief.bundles.map((b) => ({ id: b.id, pointId: b.pointId, kind: b.kind as ItemKind, quantity: b.quantity, status: b.status ?? 'AVAILABLE', needId: b.needId }));
  const names = new Map<string, string>([...shelterNames, ...relief.shelters].map((x) => [x.id, x.name]));
  const short = new Map<string, string[]>();
  for (const n of relief.needs) {
    const left = remainingNeed({ id: n.id, shelterId: n.shelterId, kind: n.kind as ItemKind, quantity: n.quantity, fulfilled: n.fulfilled ?? 0 }, plainBundles);
    if (left > 0) short.set(n.shelterId, [...(short.get(n.shelterId) ?? []), `${left} ${KIND_LABEL[n.kind as ItemKind].toLowerCase()}`]);
  }
  for (const [id, list] of short) facts.push({ topic: 'blankets', text: `${names.get(id) ?? 'A night shelter'} still needs ${list.join(', ')}` });
  if (relief.needs.length && !short.size) facts.push({ topic: 'blankets', text: 'Every night shelter that asked for warm clothes is covered' });
  const atPoint = new Map<string, number>();
  for (const b of relief.bundles) if (b.status === 'AVAILABLE') atPoint.set(b.pointId, (atPoint.get(b.pointId) ?? 0) + b.quantity);
  for (const [id, n] of atPoint) facts.push({ topic: 'blankets', text: `${n} items are waiting for pickup at ${relief.points.find((x) => x.id === id)?.name ?? 'a collection point'}` });
  return facts;
}

/** Questions worth offering, for what the user actually has. */
export function askSuggestions(journeys: { trip: Trip }[], ranked: unknown[], relief: Relief): string[] {
  return [
    journeys.length ? (journeys.some((j) => j.trip.second) ? 'Will I make my connection?' : 'Is my train late?') : null,
    ranked.length ? 'When can the kids play outside?' : null,
    relief.needs.length ? 'Which shelters need clothes?' : null,
    "How's my day?",
  ].filter((x): x is string => !!x);
}
