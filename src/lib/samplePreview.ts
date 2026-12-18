// The sample day's three verdicts, worked out the same way the Today screen
// does, so the landing page shows what the sample will show.

import { assessConnection } from '../../shared/fog';
import { CROWD_FRESH_H, crowdDelay, withCrowd, type RiderReport } from '../../shared/crowd';
import { rankGrounds, type GroundAssessment } from '../../shared/air';
import type { AirForecast } from '../../shared/forecast';
import { remainingNeed, type ItemKind } from '../../shared/relief';
import { toInput } from '../modules/fog/tripInput';
import { tripVerdict } from '../modules/fog/FogPage';
import { airVerdict } from '../modules/air/bands';
import { createLocalClient } from './local';
import { parseJson, type Model } from './amplify';
import type { Tone } from './ui';

type T = (en: string, hi: string) => string;
export type Verdict = { tone: Tone; title: string; sub: string };
export type SampleVerdicts = (t: T) => { trains: Verdict; air: Verdict; blankets: Verdict };

const LEVEL = { missed: 0, tight: 1, safe: 2 } as const;

export async function sampleVerdicts(): Promise<SampleVerdicts> {
  const { models } = createLocalClient();
  const [trips, grounds, needs, bundles, reports] = await Promise.all([
    models.Trip.list().then((r) => r.data as Model<'Trip'>[]),
    models.Ground.list().then((r) => r.data as Model<'Ground'>[]),
    models.Need.list().then((r) => r.data as Model<'Need'>[]),
    models.Bundle.list().then((r) => r.data as Model<'Bundle'>[]),
    models.DelayReport.list().then((r) => r.data as unknown as (RiderReport & { trainNo: string })[]),
  ]);

  // Other riders' fresh reports count, as on the Today screen.
  const since = Date.now() - CROWD_FRESH_H * 3_600_000;
  const shared = (leg: Parameters<typeof withCrowd>[0]) =>
    withCrowd(leg, crowdDelay(leg, reports.filter((r) => r.trainNo === leg.trainNo && Date.parse(r.reportedAt) > since)));
  const top = trips
    .filter((x) => x.active !== false)
    .map((trip) => ({ trip, live: assessConnection(toInput(trip, shared)) }))
    .sort((a, b) => LEVEL[a.live.level] - LEVEL[b.live.level])[0];

  const best = rankGrounds(
    grounds
      .map((g) => ({ g, assessment: parseJson<GroundAssessment>(g.latest), forecast: parseJson<AirForecast>(g.forecast) }))
      .filter((x): x is { g: Model<'Ground'>; assessment: GroundAssessment; forecast: AirForecast | null } => !!x.assessment),
  )[0];

  const plain = bundles.map((b) => ({ id: b.id, pointId: b.pointId, kind: b.kind as ItemKind, quantity: b.quantity, status: b.status ?? 'AVAILABLE', needId: b.needId }));
  const short = new Set(
    needs
      .filter((n) => remainingNeed({ id: n.id, shelterId: n.shelterId, kind: n.kind as ItemKind, quantity: n.quantity, fulfilled: n.fulfilled ?? 0 }, plain) > 0)
      .map((n) => n.shelterId),
  ).size;
  const waiting = bundles.filter((b) => b.status === 'AVAILABLE').reduce((n, b) => n + b.quantity, 0);

  return (t) => {
    const trip = top ? tripVerdict(top.trip, top.live, t) : null;
    const air = best ? airVerdict(best.assessment, best.forecast, t) : null;
    return {
      trains: { tone: top?.live.level ?? 'neutral', title: trip?.title ?? '', sub: trip?.sub ?? '' },
      air: { tone: air?.tone ?? 'neutral', title: air?.title ?? '', sub: air && best ? `${best.g.name}. ${air.sub}` : '' },
      blankets: {
        tone: short ? 'tight' : 'safe',
        title: short ? t(`${short} shelter${short > 1 ? 's' : ''} still short`, `${short} रैन बसेरों में अभी कमी`) : t('Every shelter covered', 'हर रैन बसेरे का इंतज़ाम'),
        sub: t(`${waiting} items waiting at collection points`, `संग्रह केंद्रों पर ${waiting} चीज़ें रखी हैं`),
      },
    };
  };
}
