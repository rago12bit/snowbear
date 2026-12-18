import { useEffect, useState, type ReactNode } from 'react';
import { assessConnection } from '../../../shared/fog';
import type { AirForecast } from '../../../shared/forecast';
import { toInput } from '../fog/tripInput';
import { rankGrounds, type GroundAssessment } from '../../../shared/air';
import { client, parseJson, type Model } from '../../lib/amplify';
import type { PageProps, TabId } from '../../lib/nav';
import { Badge, Card, Empty, PageHeader, ago } from '../../lib/ui';

export function TodayPage({ goTo }: PageProps) {
  const [alerts, setAlerts] = useState<Model<'Alert'>[]>([]);
  const [trips, setTrips] = useState<Model<'Trip'>[]>([]);
  const [grounds, setGrounds] = useState<Model<'Ground'>[]>([]);
  const [recipes, setRecipes] = useState<Model<'Recipe'>[]>([]);
  const [openBundles, setOpenBundles] = useState(0);

  useEffect(() => {
    const subs = [
      client.models.Alert.observeQuery().subscribe({ next: ({ items }) => setAlerts([...items]) }),
      client.models.Trip.observeQuery().subscribe({ next: ({ items }) => setTrips([...items]) }),
      client.models.Ground.observeQuery().subscribe({ next: ({ items }) => setGrounds([...items]) }),
      client.models.Recipe.observeQuery().subscribe({ next: ({ items }) => setRecipes([...items]) }),
    ];
    client.models.Bundle.list({ filter: { status: { eq: 'AVAILABLE' } }, limit: 1000 }).then(({ data }) =>
      setOpenBundles(data.length),
    );
    return () => subs.forEach((s) => s.unsubscribe());
  }, []);

  const activeTrips = trips.filter((t) => t.active !== false);
  const atRisk = activeTrips.filter((t) => assessConnection(toInput(t)).level !== 'safe');

  const best = rankGrounds(
    grounds
      .map((g) => ({ g, assessment: parseJson<GroundAssessment>(g.latest) }))
      .filter((x): x is { g: Model<'Ground'>; assessment: GroundAssessment } => !!x.assessment),
  )[0];

  const bestWindow = best ? parseJson<AirForecast>(best.g.forecast)?.windows[0] : undefined;

  const unread = alerts.filter((a) => !a.read).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <>
      <PageHeader title="Today" lede="Your winter at a glance: journeys, air, recipes and the blanket drive." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile tab="fog" goTo={goTo} label="Journeys" value={activeTrips.length}>
          {atRisk.length > 0 ? <Badge tone="missed">{atRisk.length} at risk</Badge> : <Badge tone="safe">All on track</Badge>}
        </Tile>
        <Tile tab="air" goTo={goTo} label="Best ground now" value={best ? best.assessment.pm25 ?? '—' : '—'}>
          {best ? `${best.g.name} · ${best.assessment.category}` : 'Add a ground'}
          {bestWindow && (
            <div className="mt-1 text-xs text-muted">
              Cleaner around {clockShort(bestWindow.start)} ({bestWindow.pm25})
            </div>
          )}
        </Tile>
        <Tile tab="kitchen" goTo={goTo} label="Recipes ready" value={recipes.filter((r) => r.status === 'READY').length}>
          {recipes.some((r) => r.status === 'TRANSCRIBING' || r.status === 'STRUCTURING') ? 'More on the way' : 'Add one'}
        </Tile>
        <Tile tab="relief" goTo={goTo} label="Bundles waiting" value={openBundles}>
          Claim a pickup
        </Tile>
      </div>

      <h2 className="mt-10 mb-3 font-display text-xl">Alerts</h2>
      {unread.length === 0 ? (
        <Empty>Nothing needs you right now.</Empty>
      ) : (
        <div className="space-y-2">
          {unread.map((a) => (
            <Card key={a.id} className="flex items-start justify-between gap-3">
              <div>
                <p className="font-medium">{a.title}</p>
                <p className="text-sm">{a.body}</p>
                <p className="mt-1 text-xs text-muted">{ago(a.createdAt)}</p>
              </div>
              <button className="text-sm underline" onClick={() => client.models.Alert.update({ id: a.id, read: true })}>
                Dismiss
              </button>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

const clockShort = (iso: string) =>
  new Date(iso)
    .toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })
    .replace(':00', '')
    .toUpperCase();

function Tile({ tab, goTo, label, value, children }: { tab: TabId; goTo: PageProps['goTo']; label: string; value: ReactNode; children: ReactNode }) {
  return (
    <button onClick={() => goTo(tab)} className="text-left">
      <Card className="h-full transition hover:border-ink">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
        <p className="mt-1 font-display text-3xl">{value}</p>
        <div className="mt-2 text-sm">{children}</div>
      </Card>
    </button>
  );
}
