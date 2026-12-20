import type { AirForecast } from '../../../shared/forecast';
import { playReport } from '../../../shared/report';
import { dataClient, listAll } from '../data-client';
import { notify } from '../notify';

const parse = <T>(v: unknown): T | null => {
  if (v == null) return null;
  if (typeof v !== 'string') return v as T;
  try {
    return JSON.parse(v) as T;
  } catch {
    return null;
  }
};

// Twice a day on EventBridge Scheduler: one note per person with grounds
// saved, the best hour across all of them, from the forecasts air-sync keeps.
export const handler = async (): Promise<{ sent: number }> => {
  const client = await dataClient();
  const grounds = await listAll((nextToken) => client.models.Ground.list({ nextToken }));
  const byOwner = new Map<string, typeof grounds>();
  for (const g of grounds) if (g.owner) byOwner.set(g.owner, [...(byOwner.get(g.owner) ?? []), g]);

  const now = Date.now();
  let sent = 0;
  for (const [owner, mine] of byOwner) {
    try {
      const report = playReport(mine.map((g) => ({ name: g.name, forecast: parse<AirForecast>(g.forecast) })), now);
      if (!report) continue;
      await notify(client, owner, { source: 'air', title: report.title, body: report.body }, { url: '/?tab=air', tag: `air-report-${report.kind}` });
      sent++;
    } catch (err) {
      console.error('ERROR air report failed for one owner', err);
    }
  }
  console.log(`air report: ${sent} sent to ${byOwner.size} people with grounds`);
  return { sent };
};
