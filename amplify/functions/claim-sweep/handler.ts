import { CLAIM_HOLD_H, lapsedClaims } from '../../../shared/relief';
import { dataClient, listAll, type DataClient } from '../data-client';

const KIND: Record<string, string> = { blanket: 'blankets', jacket: 'jackets', sweater: 'sweaters', socks: 'pairs of socks', cap: 'caps', mattress: 'mattresses', durrie: 'durries', other: 'items' };

/** The owner string a volunteer's own records carry ("sub::username"), found from any record they own. */
async function ownerOf(client: DataClient, sub: string): Promise<string | null> {
  const filter = { owner: { beginsWith: `${sub}::` } };
  for (const list of [
    () => client.models.PushSub.list({ filter, limit: 1000 }),
    () => client.models.Alert.list({ filter, limit: 1000 }),
    () => client.models.CollectionPoint.list({ filter, limit: 1000 }),
    () => client.models.Trip.list({ filter, limit: 1000 }),
  ]) {
    const { data } = await list().catch(() => ({ data: [] as { owner?: string | null }[] }));
    const hit = data.find((r) => r.owner?.startsWith(`${sub}::`));
    if (hit?.owner) return hit.owner;
  }
  return null;
}

// Runs on a schedule: hands back claims not delivered within the hold, and
// tells the volunteer who held each one.
export const handler = async (): Promise<{ lapsed: number; told: number }> => {
  const client = await dataClient();
  const claimed = await listAll((nextToken) => client.models.Bundle.list({ filter: { status: { eq: 'CLAIMED' } }, nextToken }));
  const points = new Map((await listAll((nextToken) => client.models.CollectionPoint.list({ nextToken }))).map((p) => [p.id, p.name]));
  let told = 0;
  const lapsed = lapsedClaims(claimed);
  for (const b of lapsed) {
    // Read again just before: the volunteer may have said they're still on it.
    const { data: now } = await client.models.Bundle.get({ id: b.id });
    if (!now || lapsedClaims([now]).length === 0) continue;
    const { errors } = await client.models.Bundle.update({ id: b.id, status: 'AVAILABLE', claimedBy: null, claimedAt: null, needId: null, claimedFor: null });
    if (errors) {
      console.error(`release ${b.id} failed`, JSON.stringify(errors));
      continue;
    }
    const owner = b.claimedBy ? await ownerOf(client, b.claimedBy) : null;
    if (!owner) continue;
    const what = `${b.quantity} ${KIND[b.kind ?? 'other'] ?? 'items'}`;
    await client.models.Alert.create({
      source: 'relief',
      title: 'Your pickup went back for others',
      body: `${what} at ${points.get(b.pointId) ?? 'the collection point'} weren't marked delivered within ${CLAIM_HOLD_H} hours, so other volunteers can take them now. Claim them again if you still have them.`,
      refId: b.id,
      read: false,
      owner,
    });
    told++;
  }
  return { lapsed: lapsed.length, told };
};
