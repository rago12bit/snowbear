import { useEffect, useState } from 'react';
import { VAPID_PUBLIC_KEY } from '../../shared/push';
import { client } from './amplify';

export type PushState = 'unsupported' | 'blocked' | 'off' | 'on' | 'working';

const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const b64 = (buf: ArrayBuffer | null) => (buf ? btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : '');

function deviceName() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

async function registration() {
  return (await navigator.serviceWorker.getRegistration('/')) ?? navigator.serviceWorker.register('/sw.js', { scope: '/' });
}

/** Whether this device gets push alerts, and a switch to change it. */
export function usePush() {
  const [state, setState] = useState<PushState>(() => (!supported() ? 'unsupported' : Notification.permission === 'denied' ? 'blocked' : 'off'));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!supported()) return;
    let alive = true;
    navigator.serviceWorker
      .getRegistration('/')
      .then((reg) => reg?.pushManager.getSubscription())
      .then((sub) => {
        if (alive && sub && Notification.permission === 'granted') setState('on');
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const turnOn = async () => {
    setError(null);
    setState('working');
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setState(permission === 'denied' ? 'blocked' : 'off');
        return;
      }
      const reg = await registration();
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }));
      // One row per device: skip if this endpoint is already saved.
      const { data: mine } = await client.models.PushSub.list({ filter: { endpoint: { eq: sub.endpoint } } });
      if (!mine?.length) {
        const { errors } = await client.models.PushSub.create({
          endpoint: sub.endpoint,
          p256dh: b64(sub.getKey('p256dh')),
          auth: b64(sub.getKey('auth')),
          device: deviceName(),
        });
        if (errors) throw new Error(errors.map((e) => e.message).join('; '));
      }
      await reg.showNotification('Alerts are on', {
        body: "You'll hear here when a watched connection gets tight, and when it's back on track.",
        icon: '/favicon.svg',
        tag: 'push-on',
      });
      setState('on');
    } catch (e) {
      setError((e as Error).message || 'Could not turn on alerts on this device.');
      setState('off');
    }
  };

  const turnOff = async () => {
    setError(null);
    setState('working');
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        const { data: mine } = await client.models.PushSub.list({ filter: { endpoint: { eq: sub.endpoint } } });
        await Promise.all((mine ?? []).map((m) => client.models.PushSub.delete({ id: m.id })));
        await sub.unsubscribe();
      }
      setState('off');
    } catch (e) {
      setError((e as Error).message);
      setState('on');
    }
  };

  return { state, error, turnOn, turnOff };
}
