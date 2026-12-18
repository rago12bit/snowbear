import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import type { Schema } from '../data/resource';

type Client = ReturnType<typeof generateClient<Schema>>;
export type DataClient = Client;
let client: Client | undefined;

/** IAM-authorised data client for functions granted access in the schema. */
export async function dataClient(): Promise<Client> {
  if (!client) {
    const env = process.env as Parameters<typeof getAmplifyDataClientConfig>[0];
    const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
    Amplify.configure(resourceConfig, libraryOptions);
    client = generateClient<Schema>();
  }
  return client;
}

/** Walk every page of a list query. */
export async function listAll<T>(
  page: (nextToken?: string | null) => Promise<{ data: T[]; nextToken?: string | null; errors?: unknown }>,
): Promise<T[]> {
  const out: T[] = [];
  let token: string | null | undefined;
  do {
    const res = await page(token);
    if (res.errors) throw new Error(JSON.stringify(res.errors));
    out.push(...res.data);
    token = res.nextToken;
  } while (token);
  return out;
}

/** Data client calls report failures in `errors` instead of throwing; make them throw. */
export async function must<T>(call: Promise<{ data: T; errors?: unknown }>, what: string): Promise<T> {
  const res = await call;
  if (res.errors) throw new Error(`${what} failed: ${JSON.stringify(res.errors)}`);
  return res.data;
}
