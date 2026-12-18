import webpush from 'web-push';
import { VAPID_PUBLIC_KEY, type PushPayload } from '../../shared/push';
import { listAll, must, type DataClient } from './data-client';

let ready = false;
function setup(): boolean {
  if (ready) return true;
  const key = process.env.VAPID_PRIVATE_KEY;
  if (!key || key === 'not-set') return false;
  webpush.setVapidDetails('https://github.com/rago12bit/snowbear', VAPID_PUBLIC_KEY, key);
  ready = true;
  return true;
}

/**
 * Tell someone: an alert in the app, and a push notification to every device
 * they turned alerts on for. Subscriptions the push service says are gone are
 * removed.
 */
export async function notify(
  client: DataClient,
  owner: string,
  alert: { source: 'fog' | 'air' | 'relief'; title: string; body: string; refId?: string },
  push: Omit<PushPayload, 'title' | 'body'>,
): Promise<{ pushed: number }> {
  await must(client.models.Alert.create({ ...alert, owner }), 'create alert');
  if (!setup()) return { pushed: 0 };

  const subs = await listAll((nextToken) => client.models.PushSub.list({ filter: { owner: { eq: owner } }, nextToken }));
  const payload: PushPayload = { title: alert.title, body: alert.body, ...push };
  let pushed = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), {
          TTL: 60 * 60,
          urgency: 'high',
          topic: push.tag.slice(0, 32).replace(/[^A-Za-z0-9_-]/g, '_'),
        });
        pushed++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await client.models.PushSub.delete({ id: s.id });
        else console.warn('push failed', status, (e as Error).message);
      }
    }),
  );
  return { pushed };
}
