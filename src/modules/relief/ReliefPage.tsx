import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { CheckCircle2, Navigation, Pencil, Plus, QrCode, Share2, Thermometer, Trash2, Undo2, X } from 'lucide-react';
import { remainingNeed, suggestPickups, type Bundle as PlainBundle, type ItemKind, type Need as PlainNeed } from '../../../shared/relief';
import { client, currentUserId, errorText, type Model } from '../../lib/amplify';
import { Headline, MapSheet } from '../../lib/layout';
import { MapView, type Line, type Pin } from '../../lib/MapView';
import type { PageProps } from '../../lib/nav';
import { Board, Button, Chip, Empty, ErrorNote, Field, Input, SIGNAL, Select, clock, cx, type Tone } from '../../lib/ui';
import { KIND_HI, useT, type T } from '../../lib/i18n';
import { coldTone, useRoads, useTonightLows } from './extras';
import { Poster } from './Poster';

type Point = Model<'CollectionPoint'>;
type Shelter = Model<'Shelter'>;
type Need = Model<'Need'>;
type Bundle = Model<'Bundle'>;

const KINDS: ItemKind[] = ['blanket', 'jacket', 'sweater', 'socks', 'cap', 'other'];
const plural = (n: number, kind: string, t: T) =>
  t(`${n} ${kind === 'socks' ? 'pairs of socks' : n === 1 ? kind : `${kind}s`}`, `${n} ${kind === 'socks' ? 'जोड़ी मोज़े' : KIND_HI[kind] ?? kind}`);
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
  const t = useT();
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

  // Real road routes for every pickup on the map, and how cold each shelter gets tonight.
  const pairs = [
    ...suggestions.flatMap((s) => {
      const b = bundles.find((x) => x.id === s.bundleId);
      const need = needs.find((n) => n.id === s.needId);
      const a = b && pointById.get(b.pointId);
      const z = need && shelterById.get(need.shelterId);
      return a && z ? [{ id: `s-${s.bundleId}`, from: a, to: z }] : [];
    }),
    ...mine.flatMap((b) => {
      const need = needs.find((n) => n.id === b.needId);
      const a = pointById.get(b.pointId);
      const z = need && shelterById.get(need.shelterId);
      return a && z ? [{ id: `m-${b.id}`, from: a, to: z }] : [];
    }),
  ];
  const routes = useRoads(pairs);
  const lows = useTonightLows(shelters);
  const coldest = shelters.filter((x) => lows[x.id]).sort((a, b) => lows[a.id].low - lows[b.id].low)[0];
  const [posterFor, setPosterFor] = useState<Point | null>(null);
  const isMine = (owner?: string | null) => !!me && !!owner && (owner === me || owner.startsWith(`${me}::`));
  const remove = (fn: () => Promise<{ errors?: unknown }>) => act(fn);

  const verdict: { tone: Tone; title: string; sub: string; cold?: boolean } =
    plainNeeds.length === 0
      ? {
          tone: 'neutral',
          title: t('No requests yet', 'अभी कोई माँग नहीं'),
          sub: t('Add a shelter and what it needs to start matching donations.', 'दान मिलाने के लिए कोई रैन बसेरा और उसकी ज़रूरत जोड़ें।'),
        }
      : shortShelters.size === 0
        ? {
            tone: 'safe',
            title: t('Every shelter is covered', 'हर रैन बसेरे का इंतज़ाम हो गया'),
            sub: t(`${delivered} items delivered; the rest are on the way.`, `${delivered} चीज़ें पहुँच गईं; बाक़ी रास्ते में हैं।`),
          }
        : {
            tone: suggestions.length ? 'tight' : 'missed',
            cold: true,
            title: t(`${shortShelters.size} shelter${shortShelters.size > 1 ? 's' : ''} still short`, `${shortShelters.size} रैन बसेरों में अभी कमी`),
            sub: suggestions.length
              ? t(
                  `${stillNeeded} items needed. ${suggestions.length} pickup${suggestions.length > 1 ? 's' : ''} below would cover them.`,
                  `${stillNeeded} चीज़ें चाहिए। नीचे के ${suggestions.length} पिकअप से पूरी हो जाएँगी।`,
                )
              : t(`${stillNeeded} items needed and nothing matching is waiting yet.`, `${stillNeeded} चीज़ें चाहिए, पर अभी मेल खाता कुछ नहीं रखा है।`),
          };

  const pins: Pin[] = [
    ...points.map((p) => {
      const stock = bundles.filter((b) => b.pointId === p.id && b.status === 'AVAILABLE').reduce((n, b) => n + b.quantity, 0);
      return { id: p.id, lat: p.lat, lon: p.lon, label: t(`${p.name}: ${stock} items waiting`, `${p.name}: ${stock} चीज़ें रखी हैं`), color: '#0f2140', radius: 8 };
    }),
    ...shelters.map((s) => ({
      id: s.id,
      lat: s.lat,
      lon: s.lon,
      label: `${s.name}: ${shortShelters.has(s.id) ? t('still short', 'अभी कमी') : t('covered', 'इंतज़ाम हो गया')}`,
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
        ? [
            {
              id: `s-${s.bundleId}`,
              points: routes[`s-${s.bundleId}`]?.points ?? ([[a.lat, a.lon], [z.lat, z.lon]] as [number, number][]),
              color: SIGNAL.tight,
              dashed: true,
              weight: 3,
              label: `${plural(s.quantity, s.kind, t)}, ${routes[`s-${s.bundleId}`] ? `${routes[`s-${s.bundleId}`].km} km by road` : `${s.distanceKm} km`}`,
            },
          ]
        : [];
    }),
    ...mine.flatMap((b) => {
      const need = needs.find((n) => n.id === b.needId);
      const a = pointById.get(b.pointId);
      const z = need && shelterById.get(need.shelterId);
      return a && z
        ? [{ id: `m-${b.id}`, points: routes[`m-${b.id}`]?.points ?? ([[a.lat, a.lon], [z.lat, z.lon]] as [number, number][]), color: '#1b4fa3', weight: 4, flow: true, label: 'Your pickup' }]
        : [];
    }),
  ];

  const placing = adding === 'point' || adding === 'shelter';

  return (
    <MapSheet
      map={(pad) => <MapView fill fit={!placing} pins={pins} lines={lines} picked={picked} onPick={placing ? setPicked : undefined} padBottom={pad} />}
      overlay={
        <Headline tone={verdict.tone === 'safe' ? 'go' : verdict.tone === 'missed' ? 'stop' : verdict.tone === 'tight' ? 'sodium' : undefined}>
          {placing ? (
            adding === 'point' ? (
              t('Tap the map where the collection point is.', 'मैप पर वहाँ टैप करें जहाँ संग्रह केंद्र है।')
            ) : (
              t('Tap the map where the shelter is.', 'मैप पर वहाँ टैप करें जहाँ रैन बसेरा है।')
            )
          ) : (
            <>
              {t(`${waiting} items waiting`, `${waiting} चीज़ें रखी हैं`)}
              {shortShelters.size > 0 && (
                <span className="text-muted">
                  , {t(`${shortShelters.size} shelter${shortShelters.size > 1 ? 's' : ''} short`, `${shortShelters.size} रैन बसेरों में कमी`)}
                </span>
              )}
            </>
          )}
        </Headline>
      }
    >
      <h1 className="board text-3xl">{t('Blanket Run', 'कंबल अभियान')}</h1>
      <p className="mt-1.5 text-base text-muted">
        {t(
          'Get donated warm clothes to the shelters that asked, without two volunteers driving the same load.',
          'दान के गर्म कपड़े उन रैन बसेरों तक पहुँचाएँ जिन्होंने माँगे हैं, ताकि दो स्वयंसेवक एक ही सामान न ले जाएँ।',
        )}
      </p>
      <ErrorNote message={error} />

      <div className="mt-5">
        <Board
          tone={verdict.tone}
          sub={
            <>
              {verdict.sub}
              {coldest && (
                <span className="mt-1 flex items-center gap-1.5">
                  <Thermometer size={14} className="text-ice" />
                  Coldest tonight: {coldest.name}, {lows[coldest.id].low}°C around {clock(lows[coldest.id].at)}.
                </span>
              )}
            </>
          }
        >
          {verdict.title}
        </Board>
      </div>

      {mine.length > 0 && (
        <Section title={t('Your pickups', 'आपके पिकअप')}>
          {mine.map((b) => {
            const need = needs.find((n) => n.id === b.needId);
            const from = pointById.get(b.pointId);
            const to = need && shelterById.get(need.shelterId);
            return (
              <div key={b.id} className="rounded-2xl border border-ink/25 bg-card p-4">
                <p className="text-lg font-semibold">{plural(b.quantity, b.kind, t)}</p>
                <p className="mt-0.5 text-sm text-muted">
                  {from?.name}
                  {to ? ` to ${to.name}` : ''}
                  {routes[`m-${b.id}`] && `, ${routes[`m-${b.id}`].km} km, about ${routes[`m-${b.id}`].min} min by road`}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button onClick={() => release(b.id, true)}>
                    <CheckCircle2 size={16} /> {t('Delivered', 'पहुँचा दिया')}
                  </Button>
                  {from && to && (
                    <a
                      href={directions(from, to)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-fog"
                    >
                      <Navigation size={16} /> {t('Directions', 'रास्ता')}
                    </a>
                  )}
                  <Button variant="quiet" onClick={() => release(b.id)}>
                    <Undo2 size={16} /> {t('Give it back', 'वापस छोड़ें')}
                  </Button>
                </div>
              </div>
            );
          })}
        </Section>
      )}

      <Section title={t('Pickups that would help', 'ये पिकअप मदद करेंगे')}>
        {suggestions.length === 0 ? (
          <Empty>
            {plainNeeds.length === 0
              ? t('No shelter has asked for anything yet.', 'अभी किसी रैन बसेरे ने कुछ नहीं माँगा।')
              : shortShelters.size === 0
                ? t('Every request already has a pickup on the way.', 'हर माँग के लिए पिकअप रास्ते में है।')
                : t('Nothing waiting matches what shelters asked for. Log a donation below.', 'रखा हुआ सामान माँग से मेल नहीं खाता। नीचे दान दर्ज करें।')}
          </Empty>
        ) : (
          <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
            {suggestions.map((s) => (
              <li key={s.bundleId} className="flex items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{plural(s.quantity, s.kind, t)}</p>
                  <p className="text-sm text-muted">
                    {s.pointName} to {s.shelterName},{' '}
                    {routes[`s-${s.bundleId}`] ? `${routes[`s-${s.bundleId}`].km} km, about ${routes[`s-${s.bundleId}`].min} min by road` : `${s.distanceKm} km`}
                    {lows[needs.find((n) => n.id === s.needId)?.shelterId ?? ''] && (
                      <span className="whitespace-nowrap">, {lows[needs.find((n) => n.id === s.needId)!.shelterId].low}°C tonight</span>
                    )}
                  </p>
                </div>
                <Button onClick={() => claim(s.bundleId, s.needId)}>{t("I'll take it", 'मेरे ज़िम्मे')}</Button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={t('Shelters', 'रैन बसेरे')}>
        {shelters.length === 0 ? (
          <Empty>{t('No shelters added yet.', 'अभी कोई रैन बसेरा नहीं जोड़ा गया।')}</Empty>
        ) : (
          <div className="space-y-4">
            {[...shelters]
              .sort((a, b) => Number(shortShelters.has(b.id)) - Number(shortShelters.has(a.id)) || (lows[a.id]?.low ?? 99) - (lows[b.id]?.low ?? 99))
              .map((s) => {
                const own = plainNeeds.filter((n) => n.shelterId === s.id);
                const cold = lows[s.id];
                const short = own.map((n) => ({ n, left: remainingNeed(n, plainBundles) })).filter((x) => x.left > 0);
                return (
                  <div key={s.id} className="rounded-2xl border border-line bg-card p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: shortShelters.has(s.id) ? SIGNAL.missed : SIGNAL.safe }} />
                      <PlaceName
                        name={s.name}
                        editable={isMine(s.owner)}
                        onRename={(name) => act(() => client.models.Shelter.update({ id: s.id, name }))}
                      />
                      {cold && (
                        <span
                          className="ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                          style={{ background: `color-mix(in srgb, ${SIGNAL[coldTone(cold.low)]} 14%, white)`, color: SIGNAL[coldTone(cold.low)] }}
                          title={`Lowest before 9 am, around ${clock(cold.at)}`}
                        >
                          <Thermometer size={12} /> {cold.low}°C tonight
                        </span>
                      )}
                    </div>
                    {own.length === 0 ? (
                      <p className="mt-1 text-sm text-muted">{t('No requests.', 'कोई माँग नहीं।')}</p>
                    ) : (
                      own.map((n) => (
                        <NeedBar
                          key={n.id}
                          need={n}
                          bundles={plainBundles}
                          editable={isMine(needs.find((x) => x.id === n.id)?.owner)}
                          onChange={(quantity) => act(() => client.models.Need.update({ id: n.id, quantity }))}
                          onRemove={() => remove(() => client.models.Need.delete({ id: n.id }))}
                        />
                      ))
                    )}
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                      {short.length > 0 && (
                        <a
                          className="inline-flex items-center gap-1.5 font-medium text-ice-deep hover:underline"
                          target="_blank"
                          rel="noreferrer"
                          href={`https://wa.me/?text=${encodeURIComponent(
                            `${s.name} still needs ${short.map((x) => plural(x.left, x.n.kind, t)).join(', ')}${cold ? `. It drops to ${cold.low}°C tonight` : ''}. Can you help? Drop warm clothes at a collection point or pick up a load.`,
                          )}`}
                        >
                          <Share2 size={14} /> Share what's needed
                        </a>
                      )}
                      <a className="inline-flex items-center gap-1.5 font-medium text-ice-deep hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lon}`}>
                        <Navigation size={14} /> Find it
                      </a>
                      {isMine(s.owner) && (
                        <ConfirmDelete label="shelter" onConfirm={() => remove(() => client.models.Shelter.delete({ id: s.id }))} />
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        )}
      </Section>

      <Section title={t('Waiting at collection points', 'संग्रह केंद्रों पर रखा सामान')}>
        {points.length === 0 ? (
          <Empty>{t('No collection points yet.', 'अभी कोई संग्रह केंद्र नहीं।')}</Empty>
        ) : (
          <div className="space-y-4">
            {points.map((p) => {
              const here = bundles.filter((b) => b.pointId === p.id && b.status !== 'DELIVERED');
              return (
                <div key={p.id} className="rounded-2xl border border-line bg-card p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <PlaceName name={p.name} editable={isMine(p.owner)} onRename={(name) => act(() => client.models.CollectionPoint.update({ id: p.id, name }))} />
                    <button type="button" onClick={() => setPosterFor(p)} className="ml-auto inline-flex items-center gap-1.5 text-sm font-medium text-ice-deep hover:underline">
                      <QrCode size={14} /> Poster
                    </button>
                    {isMine(p.owner) && <ConfirmDelete label="point" onConfirm={() => remove(() => client.models.CollectionPoint.delete({ id: p.id }))} />}
                  </div>
                  {here.length === 0 ? (
                    <p className="mt-1 text-sm text-muted">{t('Nothing waiting.', 'कुछ नहीं रखा।')}</p>
                  ) : (
                    <ul className="mt-1.5 space-y-1.5">
                      {here.map((b) => (
                        <li key={b.id} className="flex items-center gap-3 text-sm">
                          <span className="flex-1">{plural(b.quantity, b.kind, t)}</span>
                          {b.status === 'CLAIMED' ? (
                            <span className="text-muted">{b.claimedBy === me ? t('Yours', 'आपका') : t('Someone is on it', 'कोई ले जा रहा है')}</span>
                          ) : (
                            <>
                              {isMine(b.owner) && (
                                <button className="text-muted hover:text-stop" aria-label="Remove this donation" title="Remove this donation" onClick={() => remove(() => client.models.Bundle.delete({ id: b.id }))}>
                                  <Trash2 size={14} />
                                </button>
                              )}
                              <button className="font-semibold text-ice-deep underline underline-offset-2" onClick={() => claim(b.id)}>
                                {t('Claim', 'ज़िम्मा लें')}
                              </button>
                            </>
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

      <Section title={t('Add', 'जोड़ें')}>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['bundle', t('Log a donation', 'दान दर्ज करें')],
              ['need', t('Post a request', 'माँग भेजें')],
              ['point', t('Collection point', 'संग्रह केंद्र')],
              ['shelter', t('Shelter', 'रैन बसेरा')],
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
      {posterFor && (
        <Poster
          point={posterFor}
          needs={plainNeeds
            .map((n) => ({ n, left: remainingNeed(n, plainBundles) }))
            .filter((x) => x.left > 0)
            .map((x) => `${plural(x.left, x.n.kind, t)} for ${shelterById.get(x.n.shelterId)?.name ?? 'a shelter'}`)}
          onClose={() => setPosterFor(null)}
        />
      )}
    </MapSheet>
  );
}

/** A place's name, renamable in place by whoever added it. */
function PlaceName({ name, editable, onRename }: { name: string; editable: boolean; onRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  if (editing)
    return (
      <form
        className="reveal flex min-w-0 flex-1 gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setEditing(false);
          if (value.trim() && value !== name) onRename(value.trim());
        }}
      >
        <Input autoFocus value={value} onChange={(e) => setValue(e.target.value)} className="min-h-9 py-1" aria-label="Name" />
        <Button type="submit" className="min-h-9 px-3 text-sm">
          Save
        </Button>
      </form>
    );
  return (
    <span className="flex min-w-0 items-center gap-1.5 font-semibold">
      <span className="min-w-0">{name}</span>
      {editable && (
        <button type="button" onClick={() => (setValue(name), setEditing(true))} className="rounded p-1 text-muted hover:bg-frost hover:text-ink" aria-label={`Rename ${name}`}>
          <Pencil size={13} />
        </button>
      )}
    </span>
  );
}

function ConfirmDelete({ label, onConfirm }: { label: string; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  return asking ? (
    <span className="reveal inline-flex items-center gap-2 text-sm">
      Delete this {label}?
      <button type="button" className="font-semibold text-stop hover:underline" onClick={onConfirm}>
        Delete
      </button>
      <button type="button" className="text-muted hover:underline" onClick={() => setAsking(false)}>
        Keep
      </button>
    </span>
  ) : (
    <button type="button" onClick={() => setAsking(true)} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-stop">
      <Trash2 size={14} /> Delete
    </button>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="mb-3 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Delivered, on the way, and still missing, as one bar. */
function NeedBar({
  need,
  bundles,
  editable,
  onChange,
  onRemove,
}: {
  need: PlainNeed;
  bundles: PlainBundle[];
  editable?: boolean;
  onChange?: (quantity: number) => void;
  onRemove?: () => void;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [qty, setQty] = useState(String(need.quantity));
  const remaining = remainingNeed(need, bundles);
  const onWay = Math.max(0, need.quantity - need.fulfilled - remaining);
  const pct = (n: number) => `${(Math.min(n, need.quantity) / need.quantity) * 100}%`;
  return (
    <div className="mt-2">
      <div className="flex items-baseline justify-between text-sm">
        {editing ? (
          <form
            className="reveal flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              setEditing(false);
              const n = Math.max(1, Math.round(Number(qty)));
              if (n !== need.quantity) onChange?.(n);
            }}
          >
            <Input autoFocus type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} className="min-h-8 w-20 py-0.5" aria-label="How many are needed" />
            <span className="text-muted">{need.kind === 'socks' ? 'pairs of socks' : `${need.kind}s`}</span>
            <button type="submit" className="font-semibold text-ice-deep">
              Save
            </button>
            <button type="button" className="text-stop" onClick={onRemove}>
              Remove
            </button>
          </form>
        ) : (
          <span className="flex items-center gap-1">
            {plural(need.quantity, need.kind, t)} asked
            {editable && (
              <button type="button" onClick={() => (setQty(String(need.quantity)), setEditing(true))} className="rounded p-1 text-muted hover:bg-frost hover:text-ink" aria-label="Change this request">
                <Pencil size={12} />
              </button>
            )}
          </span>
        )}
        <span className={cx('tabular-nums', remaining > 0 ? 'font-semibold text-stop' : 'text-go')}>
          {remaining > 0
            ? t(`${remaining} still needed`, `${remaining} और चाहिए`)
            : need.fulfilled >= need.quantity
              ? t('Delivered', 'पहुँच गए')
              : t('Covered', 'इंतज़ाम हो गया')}
        </span>
      </div>
      <div className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-line">
        <div style={{ width: pct(need.fulfilled), background: SIGNAL.safe }} />
        <div style={{ width: pct(onWay), background: SIGNAL.tight }} />
      </div>
      {(need.fulfilled > 0 || onWay > 0) && (
        <p className="mt-1 text-xs text-muted">
          {need.fulfilled > 0 && t(`${need.fulfilled} delivered`, `${need.fulfilled} पहुँचे`)}
          {need.fulfilled > 0 && onWay > 0 && ', '}
          {onWay > 0 && t(`${onWay} on the way`, `${onWay} रास्ते में`)}
        </p>
      )}
    </div>
  );
}

function FormBox({ title, onClose, children, onSubmit }: { title: string; onClose?: () => void; children: React.ReactNode; onSubmit: (e: FormEvent) => void }) {
  const t = useT();
  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-2xl border border-line bg-card p-4">
      <div className="flex items-center justify-between">
        <h3 className="board text-2xl">{title}</h3>
        {onClose && (
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-muted hover:text-ink" aria-label={t('Close', 'बंद करें')}>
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
  const t = useT();
  const label = kind === 'point' ? t('collection point', 'संग्रह केंद्र') : t('shelter', 'रैन बसेरा');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!picked) return setError(t('Tap the map to place it first.', 'पहले मैप पर टैप करके जगह चुनें।'));
    const input = { name, lat: picked.lat, lon: picked.lon };
    const { errors } = kind === 'point' ? await client.models.CollectionPoint.create(input) : await client.models.Shelter.create(input);
    setError(errors ? errorText(errors) : null);
    if (!errors) onDone();
  };

  return (
    <FormBox title={t(`New ${label}`, `नया ${label}`)} onSubmit={submit}>
      <p className="text-sm text-muted">
        {picked
          ? t(`Placed at ${picked.lat.toFixed(4)}, ${picked.lon.toFixed(4)}`, `यहाँ रखा: ${picked.lat.toFixed(4)}, ${picked.lon.toFixed(4)}`)
          : t('Tap the map where it is.', 'मैप पर वहाँ टैप करें जहाँ यह है।')}
      </p>
      <Field label={t('Name', 'नाम')}>
        <Input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={
            kind === 'point' ? t('Community hall, Lajpat Nagar', 'सामुदायिक भवन, लाजपत नगर') : t('Night shelter, Sarai Kale Khan', 'रैन बसेरा, सराय काले खां')
          }
        />
      </Field>
      <ErrorNote message={error} />
      <Button type="submit" className="w-full">
        {t(`Save ${label}`, `${label} सेव करें`)}
      </Button>
    </FormBox>
  );
}

function KindAndQty({ kind, qty, setKind, setQty }: { kind: ItemKind; qty: string; setKind: (k: ItemKind) => void; setQty: (q: string) => void }) {
  const t = useT();
  return (
    <div className="grid grid-cols-2 gap-2.5">
      <Field label={t('What', 'क्या')}>
        <Select value={kind} onChange={(e) => setKind(e.target.value as ItemKind)}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(k[0].toUpperCase() + k.slice(1), KIND_HI[k])}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('How many', 'कितने')}>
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
  const t = useT();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const { errors } = await client.models.Bundle.create({ pointId, kind, quantity: Number(qty), status: 'AVAILABLE' });
    setError(errors ? errorText(errors) : null);
    if (!errors) onDone();
  };

  return (
    <FormBox title={t('Log a donation', 'दान दर्ज करें')} onSubmit={submit}>
      <Field label={t('Dropped at', 'कहाँ रखा')}>
        <Select required value={pointId} onChange={(e) => setPointId(e.target.value)}>
          <option value="">{t('Choose a collection point', 'संग्रह केंद्र चुनें')}</option>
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
        {t('Log donation', 'दान दर्ज करें')}
      </Button>
    </FormBox>
  );
}

function NeedForm({ shelters, onDone }: { shelters: Shelter[]; onDone: () => void }) {
  const [shelterId, setShelterId] = useState(shelters[0]?.id ?? '');
  const [kind, setKind] = useState<ItemKind>('blanket');
  const [qty, setQty] = useState('20');
  const [error, setError] = useState<string | null>(null);
  const t = useT();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const { errors } = await client.models.Need.create({ shelterId, kind, quantity: Number(qty), fulfilled: 0 });
    setError(errors ? errorText(errors) : null);
    if (!errors) onDone();
  };

  return (
    <FormBox title={t('Post a request', 'माँग भेजें')} onSubmit={submit}>
      <Field label={t('Shelter', 'रैन बसेरा')}>
        <Select required value={shelterId} onChange={(e) => setShelterId(e.target.value)}>
          <option value="">{t('Choose a shelter', 'रैन बसेरा चुनें')}</option>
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
        {t('Post request', 'माँग भेजें')}
      </Button>
    </FormBox>
  );
}
