// The public half of the key pair that signs push messages (VAPID). Public by
// design: browsers need it to subscribe. The private half is a backend secret.
export const VAPID_PUBLIC_KEY = 'BK7TVuqMcPszK8jsbUvMK6GgQDfTYytvwEbW8e7Y5F7nLKU_skMhup80eyX9GD_qEtvfX6zdbSygh0ILZe5PPLA';

/** What a push message carries; the service worker turns it into a notification. */
export interface PushPayload {
  title: string;
  body: string;
  /** Where tapping the notification takes you, e.g. "/?tab=fog". */
  url: string;
  /** Notifications with the same tag replace each other, so one trip shows one. */
  tag: string;
}
