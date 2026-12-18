import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { CheckCircle2, Navigation, Plus, Undo2, X } from 'lucide-react';
import { remainingNeed, suggestPickups, type Bundle as PlainBundle, type ItemKind, type Need as PlainNeed } from '../../../shared/relief';
import { client, currentUserId, errorText, type Model } from '../../lib/amplify';
import { Headline, MapSheet } from '../../lib/layout';
import { MapView, type Line, type Pin } from '../../lib/MapView';
import type { PageProps } from '../../lib/nav';
import { Board, Button, Chip, Empty, ErrorNote, Field, Input, SIGNAL, Select, cx, type Tone } from '../../lib/ui';

type Point = Model<'CollectionPoint'>;
type Shelter = Model<'Shelter'>;
type Need = Model<'Need'>;
type Bundle = Model<'Bundle'>;

const KINDS: ItemKind[] = ['blanket', 'jacket', 'sweater', 'socks', 'cap', 'other'];
const plural = (n: number, kind: string) => `${n} ${kind === 'socks' ? 'pairs of socks' : n === 1 ? kind : `${kind}s`}`;
const directions = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  `https://www.google.com/maps/dir/?api=1&origin=${a.lat},${a.lon}&destination=${b.lat},${b.lon}&travelmode=driving`;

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

type Adding = 'point' | 'shelter' | 'bundle' | 'need' | null;

export function ReliefPage(_: PageProps) {
  const { points, shelters, needs, bundles, reload } = useReliefData();
  const [me, setMe] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<Adding>(null);
  const [picked, setPicked] = useState<{ lat: number; lon: number } | null>(null);

  useEffect(() => {
    currentUserId().then(setMe);
  }, []);

  const pointById = useMemo(() => new Map(points.map((p) => [p.id, p])), [points]);
  const shelterById = useMemo(() => new Map(shelters.map((s) => [s.id, s])), [shelters]);

  const plainBundles: PlainBundle[] = useMemo(
    () =>
      bundles.map((b) => ({ id: b.id, pointId: b.pointId, kind: b.kind as ItemKind, quantity: b.quantity, status: b.status ?? 'AVAILABLE', needId: b.needId })),
    [bundles],
  );
  const plainNeeds: PlainNeed[] = useMemo(
    () => needs.map((n) => ({ id: n.id, shelterId: n.shelterId, kind: n.kind as ItemKind, quantity: n.quantity, fulfilled: n.fulfilled ?? 0 })),
    [needs],
  );
  const suggestions = useMemo(() => suggestPickups(plainBundles, plainNeeds, points, shelters), [plainBundles, plainNeeds, points, shelters]);

  const act = async (fn: () => Promise<{ errors?: unknown }>) => {
    const { errors } = await fn();
    setError(errors ? errorText(errors) : null);
    await reload();
  };
  const claim = (id: string, needId?: string) => act(() => client.mutations.claimBundle({ bundleId: id, needId }));
  const release = (id: string, delivered = false) => act(() => client.mutations.releaseBundle({ bundleId: id, delivered }));

  const mine = bundles.filter((b) => b.status === 'CLAIMED' && b.claimedBy === me);
  const waiting = bundles.filter((b) => b.status === 'AVAILABLE').reduce((n, b) => n + b.quantity, 0);
  const delivered = bundles.filter((b) => b.status === 'DELIVERED').reduce((n, b) => n + b.quantity, 0);
  const shortShelters = new Set(plainNeeds.filter((n) => remainingNeed(n, plainBundles) > 0).map((n) => n.shelterId));
  const stillNeeded = plainNeeds.reduce((s, n) => s + remainingNeed(n, plainBundles), 0);

  const verdict: { tone: Tone; title: string; sub: string } =
    plainNeeds.length === 0
      ? { tone: 'neutral', title: 'No requests yet', sub: 'Add a shelter and what it needs to start matching donations.' }
      : shortShelters.size === 0
        ? { tone: 'safe', title: 'Every shelter is covered', sub: `${delivered} items delivered; the rest are on the way.` }
        : {
            tone: suggestions.length ? 'tight' : 'missed',
            title: `${shortShelters.size} shelter${shortShelters.size > 1 ? 's' : ''} still short`,
            sub: suggestions.length
              ? `${stillNeeded} items needed. ${suggestions.length} pickup${suggestions.length > 1 ? 's' : ''} below would cover them.`
              : `${stillNeeded} items needed and nothing matching is waiting yet.`,
          };

  const pins: Pin[] = [
    ...points.map((p) => {
      const stock = bundles.filter((b) => b.pointId === p.id && b.status === 'AVAILABLE').reduce((n, b) => n + b.quantity, 0);
      return { id: p.id, lat: p.lat, lon: p.lon, label: `${p.name}: ${stock} items waiting`, color: '#1f2a37', radius: 8 };
    }),
    ...shelters.map((s) => ({
      id: s.id,
      lat: s.lat,
      lon: s.lon,
      label: `${s.name}${shortShelters.has(s.id) ? ': still short' : ': covered'}`,
      color: shortShelters.has(s.id) ? SIGNAL.missed : SIGNAL.safe,
      radius: 9,
      glow: shortShelters.has(s.id),
    })),
  ];
  const lines: Line[] = [
    ...suggestions.flatMap((s) => {
      const b = bundles.find((x) => x.id === s.bundleId);
      const need = needs.find((n) => n.id === s.needId);
      const a = b && pointById.get(b.pointId);
      const z = need && shelterById.get(need.shelterId);
      return a && z
        ? [{ id: `s-${s.bundleId}`, points: [[a.lat, a.lon], [z.lat, z.lon]] as [number, number][], color: SIGNAL.tight, dashed: true, weight: 3, label: `${plural(s.quantity, s.kind)}, ${s.distanceKm} km` }]
        : [];
    }),
    ...mine.flatMap((b) => {
      const need = needs.find((n) => n.id === b.needId);
      const a = pointById.get(b.pointId);
      const z = need && shelterById.get(need.shelterId);
      return a && z ? [{ id: `m-${b.id}`, points: [[a.lat, a.lon], [z.lat, z.lon]] as [number, number][], color: '#1f2a37', weight: 4, label: 'Your pickup' }] : [];
    }),
  ];

  const placing = adding === 'point' || adding === 'shelter';

  return (
    <MapSheet
      map={(pad) => <MapView fill fit={!placing} pins={pins} lines={lines} picked={picked} onPick={placing ? setPicked : undefined} padBottom={pad} />}
      overlay={
        <Headline tone={verdict.tone === 'safe' ? 'go' : verdict.tone === 'missed' ? 'stop' : verdict.tone === 'tight' ? 'sodium' : undefined}>
          {placing ? (
            `Tap the map where the ${adding === 'point' ? 'collection point' : 'shelter'} is.`
          ) : (
            <>
              {waiting} items waiting
              {shortShelters.size > 0 && <span className="text-muted">, {shortShelters.size} shelter{shortShelters.size > 1 ? 's' : ''} short</span>}
            </>
          )}
        </Headline>
      }
    >
      <h1 className="board text-3xl">Blanket Run</h1>
      <p className="mt-1.5 text-[15px] text-muted">Get donated warm clothes to the shelters that asked, without two volunteers driving the same load.</p>
      <ErrorNote message={error} />

      <div className="mt-5">
        <Board tone={verdict.tone} sub={verdict.sub}>
          {verdict.title}
        </Board>
      </div>

      {mine.length > 0 && (
        <Section title="Your pickups">
          {mine.map((b) => {
            const need = needs.find((n) => n.id === b.needId);
            const from = pointById.get(b.pointId);
            const to = need && shelterById.get(need.shelterId);
            return (
              <div key={b.id} className="rounded-2xl border border-ink/25 bg-card p-4">
                <p className="text-[17px] font-semibold">{plural(b.quantity, b.kind)}</p>
                <p className="mt-0.5 text-sm text-muted">
                  {from?.name}
                  {to ? ` to ${to.name}` : ''}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button onClick={() => release(b.id, true)}>
                    <CheckCircle2 size={16} /> Delivered
                  </Button>
                  {from && to && (
                    <a
                      href={directions(from, to)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-card px-4 text-[15px] font-semibold hover:border-fog"
                    >
                      <Navigation size={16} /> Directions
                    </a>
                  )}
                  <Button variant="quiet" onClick={() => release(b.id)}>
                    <Undo2 size={16} /> Give it back
                  </Button>
                </div>
              </div>
            );
          })}
        </Section>
      )}

      <Section title="Pickups that would help">
        {suggestions.length === 0 ? (
          <Empty>
            {plainNeeds.length === 0
              ? 'No shelter has asked for anything yet.'
              : shortShelters.size === 0
                ? 'Every request already has a pickup on the way.'
                : 'Nothing waiting matches what shelters asked for. Log a donation below.'}
          </Empty>
        ) : (
          <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
            {suggestions.map((s) => (
              <li key={s.bundleId} className="flex items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{plural(s.quantity, s.kind)}</p>
                  <p className="text-sm text-muted">
                    {s.pointName} to {s.shelterName}, {s.distanceKm} km
                  </p>
                </div>
                <Button onClick={() => claim(s.bundleId, s.needId)}>I'll take it</Button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Shelters">
        {shelters.length === 0 ? (
          <Empty>No shelters added yet.</Empty>
        ) : (
          <div className="space-y-4">
            {shelters.map((s) => {
              const own = plainNeeds.filter((n) => n.shelterId === s.id);
              return (
                <div key={s.id}>
                  <p className="flex items-center gap-2 font-semibold">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: shortShelters.has(s.id) ? SIGNAL.missed : SIGNAL.safe }} />
                    {s.name}
                  </p>
                  {own.length === 0 ? (
                    <p className="mt-1 text-sm text-muted">No requests.</p>
                  ) : (
                    own.map((n) => <NeedBar key={n.id} need={n} bundles={plainBundles} />)
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <Section title="Waiting at collection points">
        {points.length === 0 ? (
          <Empty>No collection points yet.</Empty>
        ) : (
          <div className="space-y-4">
            {points.map((p) => {
              const here = bundles.filter((b) => b.pointId === p.id && b.status !== 'DELIVERED');
              return (
                <div key={p.id}>
                  <p className="font-semibold">{p.name}</p>
                  {here.length === 0 ? (
                    <p className="mt-1 text-sm text-muted">Nothing waiting.</p>
                  ) : (
                    <ul className="mt-1.5 space-y-1.5">
                      {here.map((b) => (
                        <li key={b.id} className="flex items-center gap-3 text-sm">
                          <span className="flex-1">{plural(b.quantity, b.kind)}</span>
                          {b.status === 'CLAIMED' ? (
                            <span className="text-muted">{b.claimedBy === me ? 'Yours' : 'Someone is on it'}</span>
                          ) : (
                            <button className="font-semibold underline underline-offset-2" onClick={() => claim(b.id)}>
                              Claim
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <Section title="Add">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['bundle', 'Log a donation'],
              ['need', 'Post a request'],
              ['point', 'Collection point'],
              ['shelter', 'Shelter'],
            ] as const
          ).map(([k, label]) => (
            <Chip
              key={k}
              active={adding === k}
              onClick={() => {
                setPicked(null);
                setAdding(adding === k ? null : k);
              }}
            >
              <Plus size={14} /> {label}
            </Chip>
          ))}
        </div>
        <div className="mt-3">
          {(adding === 'point' || adding === 'shelter') && (
            <PlaceForm
              kind={adding}
              picked={picked}
              onDone={() => {
                setPicked(null);
                setAdding(null);
                void reload();
              }}
            />
          )}
          {adding === 'bundle' && <BundleForm points={points} onDone={() => (setAdding(null), void reload())} />}
          {adding === 'need' && <NeedForm shelters={shelters} onDone={() => (setAdding(null), void reload())} />}
        </div>
      </Section>
    </MapSheet>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="mb-3 text-[17px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Delivered, on the way, and still missing, as one bar. */
function NeedBar({ need, bundles }: { need: PlainNeed; bundles: PlainBundle[] }) {
  const remaining = remainingNeed(need, bundles);
  const onWay = Math.max(0, need.quantity - need.fulfilled - remaining);
  const pct = (n: number) => `${(Math.min(n, need.quantity) / need.quantity) * 100}%`;
  return (
    <div className="mt-2">
      <div className="flex items-baseline justify-between text-sm">
        <span>{plural(need.quantity, need.kind)} asked</span>
        <span className={cx('tabular-nums', remaining > 0 ? 'font-semibold text-stop' : 'text-go')}>
          {remaining > 0 ? `${remaining} still needed` : need.fulfilled >= need.quantity ? 'Delivered' : 'Covered'}
        </span>
      </div>
      <div className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-line">
        <div style={{ width: pct(need.fulfilled), background: SIGNAL.safe }} />
        <div style={{ width: pct(onWay), background: SIGNAL.tight }} />
      </div>
      {(need.fulfilled > 0 || onWay > 0) && (
        <p className="mt-1 text-xs text-muted">
          {need.fulfilled > 0 && `${need.fulfilled} delivered`}
          {need.fulfilled > 0 && onWay > 0 && ', '}
          {onWay > 0 && `${onWay} on the way`}
        </p>
      )}
    </div>
  );
}

function FormBox({ title, onClose, children, onSubmit }: { title: string; onClose?: () => void; children: React.ReactNode; onSubmit: (e: FormEvent) => void }) {
  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-2xl border border-line bg-card p-4">
      <div className="flex items-center justify-between">
        <h3 className="board text-2xl">{title}</h3>
        {onClose && (
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-muted hover:text-ink" aria-label="Close">
            <X size={18} />
          </button>
        )}
      </div>
      {children}
    </form>
  );
}

function PlaceForm({ kind, picked, onDone }: { kind: 'point' | 'shelter'; picked: { lat: number; lon: number } | null; onDone: () => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const label = kind === 'point' ? 'collection point' : 'shelter';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!picked) return setError('Tap the map to place it first.');
    const input = { name, lat: picked.lat, lon: picked.lon };
    const { errors } = kind === 'point' ? await client.models.CollectionPoint.create(input) : await client.models.Shelter.create(input);
    setError(errors ? errorText(errors) : null);
    if (!errors) onDone();
  };

  return (
    <FormBox title={`New ${label}`} onSubmit={submit}>
      <p className="text-sm text-muted">{picked ? `Placed at ${picked.lat.toFixed(4)}, ${picked.lon.toFixed(4)}` : 'Tap the map where it is.'}</p>
      <Field label="Name">
        <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'point' ? 'Community hall, Lajpat Nagar' : 'Night shelter, Sarai Kale Khan'} />
      </Field>
      <ErrorNote message={error} />
      <Button type="submit" className="w-full">
        Save {label}
      </Button>
    </FormBox>
  );
}

function KindAndQty({ kind, qty, setKind, setQty }: { kind: ItemKind; qty: string; setKind: (k: ItemKind) => void; setQty: (q: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2.5">
      <Field label="What">
        <Select value={kind} onChange={(e) => setKind(e.target.value as ItemKind)}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {k[0].toUpperCase() + k.slice(1)}
            </option>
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
  const [pointId, setPointId] = useState(points[0]?.id ?? '');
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
    <FormBox title="Log a donation" onSubmit={submit}>
      <Field label="Dropped at">
        <Select required value={pointId} onChange={(e) => setPointId(e.target.value)}>
          <option value="">Choose a collection point</option>
          {points.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>
      <KindAndQty kind={kind} qty={qty} setKind={setKind} setQty={setQty} />
      <ErrorNote message={error} />
      <Button type="submit" className="w-full">
        Log donation
      </Button>
    </FormBox>
  );
}

function NeedForm({ shelters, onDone }: { shelters: Shelter[]; onDone: () => void }) {
  const [shelterId, setShelterId] = useState(shelters[0]?.id ?? '');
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
    <FormBox title="Post a request" onSubmit={submit}>
      <Field label="Shelter">
        <Select required value={shelterId} onChange={(e) => setShelterId(e.target.value)}>
          <option value="">Choose a shelter</option>
          {shelters.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      <KindAndQty kind={kind} qty={qty} setKind={setKind} setQty={setQty} />
      <ErrorNote message={error} />
      <Button type="submit" className="w-full">
        Post request
      </Button>
    </FormBox>
  );
}
