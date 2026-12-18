import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { suggestPickups, type ItemKind } from '../../../shared/relief';
import { client, currentUserId, errorText, type Model } from '../../lib/amplify';
import { MapView } from '../../lib/MapView';
import type { PageProps } from '../../lib/nav';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, PageHeader, Select } from '../../lib/ui';

type Point = Model<'CollectionPoint'>;
type Shelter = Model<'Shelter'>;
type Need = Model<'Need'>;
type Bundle = Model<'Bundle'>;

const KINDS: ItemKind[] = ['blanket', 'jacket', 'sweater', 'socks', 'cap', 'other'];
const POINT_COLOR = '#2f6b4f';
const SHELTER_COLOR = '#c2562f';

// Claims run through a custom mutation, which doesn't fire model subscriptions,
// so this page polls instead of using observeQuery.
function useReliefData() {
  const [state, setState] = useState({ points: [] as Point[], shelters: [] as Shelter[], needs: [] as Need[], bundles: [] as Bundle[] });
  const reload = useCallback(async () => {
    const [p, s, n, b] = await Promise.all([
      client.models.CollectionPoint.list({ limit: 500 }),
      client.models.Shelter.list({ limit: 500 }),
      client.models.Need.list({ limit: 500 }),
      client.models.Bundle.list({ limit: 1000 }),
    ]);
    setState({ points: p.data, shelters: s.data, needs: n.data, bundles: b.data });
  }, []);
  useEffect(() => {
    void reload();
    const t = setInterval(reload, 10_000);
    return () => clearInterval(t);
  }, [reload]);
  return { ...state, reload };
}

export function ReliefPage(_: PageProps) {
  const { points, shelters, needs, bundles, reload } = useReliefData();
  const [me, setMe] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ lat: number; lon: number } | null>(null);

  useEffect(() => {
    currentUserId().then(setMe);
  }, []);

  const pointName = (id: string) => points.find((p) => p.id === id)?.name ?? 'Unknown point';
  const shelterName = (id: string) => shelters.find((s) => s.id === id)?.name ?? 'Unknown shelter';

  const suggestions = useMemo(
    () =>
      suggestPickups(
        bundles.map((b) => ({ id: b.id, pointId: b.pointId, kind: b.kind as ItemKind, quantity: b.quantity, status: b.status ?? 'AVAILABLE' })),
        needs.map((n) => ({ id: n.id, shelterId: n.shelterId, kind: n.kind as ItemKind, quantity: n.quantity, fulfilled: n.fulfilled ?? 0 })),
        points,
        shelters,
      ),
    [bundles, needs, points, shelters],
  );

  const act = async (fn: () => Promise<{ errors?: unknown }>) => {
    const { errors } = await fn();
    setError(errors ? errorText(errors) : null);
    await reload();
  };
  const claim = (id: string) => act(() => client.mutations.claimBundle({ bundleId: id }));
  const release = (id: string, delivered = false) => act(() => client.mutations.releaseBundle({ bundleId: id, delivered }));

  const pins = [
    ...points.map((p) => ({ id: p.id, lat: p.lat, lon: p.lon, label: `Collection: ${p.name}`, color: POINT_COLOR })),
    ...shelters.map((s) => ({ id: s.id, lat: s.lat, lon: s.lon, label: `Shelter: ${s.name}`, color: SHELTER_COLOR })),
  ];

  const open = bundles.filter((b) => b.status !== 'DELIVERED');

  return (
    <>
      <PageHeader
        title="Blanket Run"
        lede="Turn a pile of donated blankets and jackets into deliveries. See what each collection point has, what shelters asked for, and claim a pickup so nobody doubles up."
      />
      <ErrorNote message={error} />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Card>
            <MapView pins={pins} picked={picked} onPick={setPicked} height={300} />
            <p className="mt-2 text-xs text-muted">
              <span style={{ color: POINT_COLOR }}>●</span> collection points <span className="ml-3" style={{ color: SHELTER_COLOR }}>●</span> shelters. Click the map to place a new one.
            </p>
          </Card>

          <section>
            <h2 className="mb-2 font-display text-xl">Suggested pickups</h2>
            {suggestions.length === 0 ? (
              <Empty>Nothing to match yet. Add a shelter's needs and some bundles.</Empty>
            ) : (
              <div className="space-y-2">
                {suggestions.map((s) => {
                  const b = bundles.find((x) => x.id === s.bundleId)!;
                  return (
                    <Card key={s.bundleId} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <strong>{s.quantity} {s.kind}s</strong> from {s.pointName} → {s.shelterName}
                        <span className="ml-2 text-sm text-muted">{s.distanceKm} km</span>
                      </span>
                      {b.status === 'AVAILABLE' && <Button onClick={() => claim(s.bundleId)}>Claim</Button>}
                    </Card>
                  );
                })}
              </div>
            )}
          </section>

          <section>
            <h2 className="mb-2 font-display text-xl">All bundles</h2>
            {open.length === 0 ? (
              <Empty>No bundles logged yet.</Empty>
            ) : (
              <div className="space-y-2">
                {open.map((b) => (
                  <Card key={b.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {b.quantity} {b.kind}s at {pointName(b.pointId)}{' '}
                      <Badge tone={b.status === 'CLAIMED' ? 'tight' : 'safe'}>
                        {b.status === 'CLAIMED' ? (b.claimedBy === me ? 'Claimed by you' : 'Claimed') : 'Available'}
                      </Badge>
                    </span>
                    <span className="flex gap-2">
                      {b.status === 'AVAILABLE' && <Button onClick={() => claim(b.id)}>Claim</Button>}
                      {b.status === 'CLAIMED' && b.claimedBy === me && (
                        <>
                          <Button variant="ghost" onClick={() => release(b.id)}>Release</Button>
                          <Button onClick={() => release(b.id, true)}>Delivered</Button>
                        </>
                      )}
                    </span>
                  </Card>
                ))}
              </div>
            )}
          </section>

          <section>
            <h2 className="mb-2 font-display text-xl">Shelter needs</h2>
            {needs.length === 0 ? (
              <Empty>No requests yet.</Empty>
            ) : (
              <ul className="space-y-1 text-sm">
                {needs.map((n) => (
                  <li key={n.id}>
                    {shelterName(n.shelterId)} needs <strong>{n.quantity - (n.fulfilled ?? 0)} {n.kind}s</strong>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="space-y-4">
          <PlaceForm kind="point" picked={picked} onDone={() => { setPicked(null); void reload(); }} />
          <PlaceForm kind="shelter" picked={picked} onDone={() => { setPicked(null); void reload(); }} />
          <BundleForm points={points} onDone={reload} />
          <NeedForm shelters={shelters} onDone={reload} />
        </div>
      </div>
    </>
  );
}

function PlaceForm({ kind, picked, onDone }: { kind: 'point' | 'shelter'; picked: { lat: number; lon: number } | null; onDone: () => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const label = kind === 'point' ? 'collection point' : 'shelter';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!picked) return setError('Click the map first.');
    const input = { name, lat: picked.lat, lon: picked.lon };
    const { errors } = kind === 'point' ? await client.models.CollectionPoint.create(input) : await client.models.Shelter.create(input);
    setError(errors ? errorText(errors) : null);
    if (!errors) {
      setName('');
      onDone();
    }
  };

  return (
    <Card>
      <form onSubmit={submit} className="space-y-2">
        <Field label={`New ${label}`} hint={picked ? 'Uses the spot you clicked on the map' : 'Click the map to choose a spot'}>
          <Input required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <ErrorNote message={error} />
        <Button type="submit" variant="ghost" className="w-full">
          Add {label}
        </Button>
      </form>
    </Card>
  );
}

function KindAndQty({ kind, qty, setKind, setQty }: { kind: ItemKind; qty: string; setKind: (k: ItemKind) => void; setQty: (q: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <Field label="Item">
        <Select value={kind} onChange={(e) => setKind(e.target.value as ItemKind)}>
          {KINDS.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </Select>
      </Field>
      <Field label="How many">
        <Input required type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} />
      </Field>
    </div>
  );
}

function BundleForm({ points, onDone }: { points: Point[]; onDone: () => void }) {
  const [pointId, setPointId] = useState('');
  const [kind, setKind] = useState<ItemKind>('blanket');
  const [qty, setQty] = useState('10');
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const { errors } = await client.models.Bundle.create({ pointId, kind, quantity: Number(qty), status: 'AVAILABLE' });
    setError(errors ? errorText(errors) : null);
    if (!errors) onDone();
  };

  return (
    <Card>
      <form onSubmit={submit} className="space-y-2">
        <Field label="Log donated items at">
          <Select required value={pointId} onChange={(e) => setPointId(e.target.value)}>
            <option value="">Choose a collection point</option>
            {points.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
        </Field>
        <KindAndQty kind={kind} qty={qty} setKind={setKind} setQty={setQty} />
        <ErrorNote message={error} />
        <Button type="submit" variant="ghost" className="w-full">Log bundle</Button>
      </form>
    </Card>
  );
}

function NeedForm({ shelters, onDone }: { shelters: Shelter[]; onDone: () => void }) {
  const [shelterId, setShelterId] = useState('');
  const [kind, setKind] = useState<ItemKind>('blanket');
  const [qty, setQty] = useState('20');
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const { errors } = await client.models.Need.create({ shelterId, kind, quantity: Number(qty), fulfilled: 0 });
    setError(errors ? errorText(errors) : null);
    if (!errors) onDone();
  };

  return (
    <Card>
      <form onSubmit={submit} className="space-y-2">
        <Field label="A shelter needs">
          <Select required value={shelterId} onChange={(e) => setShelterId(e.target.value)}>
            <option value="">Choose a shelter</option>
            {shelters.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
        </Field>
        <KindAndQty kind={kind} qty={qty} setKind={setKind} setQty={setQty} />
        <ErrorNote message={error} />
        <Button type="submit" variant="ghost" className="w-full">Post need</Button>
      </form>
    </Card>
  );
}
