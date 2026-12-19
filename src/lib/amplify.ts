import { Amplify } from 'aws-amplify';
import { getCurrentUser } from 'aws-amplify/auth';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../amplify/data/resource';
import { LOCAL_USER, createLocalClient } from './local';

// amplify_outputs.json is written by `npm run sandbox`. Without it the app runs
// in local preview mode: sample data, kept in the browser, no AWS calls.
const found = import.meta.glob('../../amplify_outputs.json', { eager: true, import: 'default' });
const outputs = Object.values(found)[0] as Parameters<typeof Amplify.configure>[0] | undefined;
// Every data call signs in through the user pool, so the client never needs
// identity-pool credentials. Leaving the pool out stops Amplify fetching them on
// each request, which Cognito rate-limits when many requests start together.
if (outputs) {
  const { identity_pool_id: _unused, ...auth } = (outputs as { auth?: Record<string, unknown> }).auth ?? {};
  Amplify.configure({ ...outputs, auth } as Parameters<typeof Amplify.configure>[0]);
}

// Demo: the same in-browser client with a seeded winter day, so anyone can
// try the app without an account. Turned on by ?demo, remembered for the tab.
const DEMO_KEY = 'sb-demo';
if (new URLSearchParams(location.search).has('demo')) sessionStorage.setItem(DEMO_KEY, '1');
export const demoMode = sessionStorage.getItem(DEMO_KEY) === '1';

export function startDemo() {
  sessionStorage.setItem(DEMO_KEY, '1');
  location.assign(`${location.pathname}?demo`);
}
export function leaveDemo() {
  sessionStorage.removeItem(DEMO_KEY);
  location.assign(location.pathname);
}

export const localMode = !outputs || demoMode;
/** True when a real AWS backend is configured (whether or not we're in the demo). */
export const hasBackend = !!outputs;

type Client = ReturnType<typeof generateClient<Schema>>;
export const client: Client = localMode ? (createLocalClient() as unknown as Client) : generateClient<Schema>();
export type Model<K extends keyof Schema> = Schema[K]['type'];
/**
 * The real backend for the few calls the sample day makes too (Ask Snowbear and
 * read-outs): signed in through the user pool, the sample day through the API key.
 */
export const remote: Client | null = outputs ? generateClient<Schema>({ authMode: localMode ? 'apiKey' : 'userPool' }) : null;

export async function currentUserId(): Promise<string> {
  return localMode ? LOCAL_USER : (await getCurrentUser()).userId;
}

/** JSON fields come back as strings or objects depending on the path; normalise. */
export function parseJson<T>(value: unknown): T | null {
  if (value == null) return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
  return value as T;
}

export const errorText = (errors: unknown) =>
  Array.isArray(errors) ? errors.map((e: { message?: string }) => e.message ?? String(e)).join('; ') : String(errors);
