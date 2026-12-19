import { useEffect, useState } from 'react';
import { CloudOff, RefreshCw } from 'lucide-react';
import { localMode } from './amplify';

export type LiveStatus = 'loading' | 'ready' | 'offline';

type Observable<T> = {
  subscribe: (o: { next: (v: { items: T[]; isSynced: boolean }) => void; error?: (e: unknown) => void }) => { unsubscribe: () => void };
};

// ---------- The last good copy, kept on the phone ----------
//
// On a train the signal comes and goes. Each list keeps its last good copy in
// the browser, so with no connection the app still shows what it had, and
// says when that was. Not on the sample day, which starts fresh each time.

const SAVED = 'sb-saved:';

export function save(key: string, items: unknown) {
  if (localMode) return;
  try {
    localStorage.setItem(SAVED + key, JSON.stringify({ at: new Date().toISOString(), items }));
  } catch {
    // Full or blocked: the copy is a nicety.
  }
}

export function saved<T>(key: string): { at: string; items: T } | null {
  if (localMode) return null;
  try {
    const raw = localStorage.getItem(SAVED + key);
    return raw ? (JSON.parse(raw) as { at: string; items: T }) : null;
  } catch {
    return null;
  }
}

/** Forget every saved list, as on signing out. */
export function clearSaved() {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(SAVED))
      .forEach((k) => localStorage.removeItem(k));
  } catch {
    // Nothing to clear.
  }
}

/** How long to wait for the first answer before saying the server can't be reached. */
const GIVE_UP_MS = 12_000;

/**
 * A live list from the backend that knows the difference between "nothing
 * here yet", "still loading" and "couldn't reach the server", so a failed
 * load never reads as an empty account.
 */
export function useLive<T>(
  make: () => Observable<T>,
  /** A one-item list call: the live query can report an empty, "synced" list when the request failed. */
  check: () => Promise<{ errors?: unknown[] | null }>,
  /** Keep the last good list on the phone under this name, to show when offline. */
  key?: string,
): { items: T[]; status: LiveStatus; retry: () => void; savedAt: string | null } {
  const [items, setItems] = useState<T[]>([]);
  const [status, setStatus] = useState<LiveStatus>('loading');
  const [attempt, setAttempt] = useState(0);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let synced = false;
    let reachable: boolean | null = null;
    let count = 0;
    const settle = () => {
      if (!alive) return;
      if (count > 0) return setStatus('ready');
      if (reachable === false) {
        // No connection: the last good copy, if there is one.
        const copy = key ? saved<T[]>(key) : null;
        if (copy?.items.length) {
          setItems(copy.items);
          setSavedAt(copy.at);
        }
        return setStatus('offline');
      }
      if (reachable && synced) setStatus('ready');
    };
    const timer = setTimeout(() => alive && (reachable !== true || !synced) && count === 0 && setStatus('offline'), GIVE_UP_MS);
    check()
      .then((r) => (reachable = !(r.errors && r.errors.length)))
      .catch(() => (reachable = false))
      .finally(settle);
    const sub = make().subscribe({
      next: ({ items: next, isSynced }) => {
        if (reachable === false && next.length === 0) return settle();
        setItems([...next]);
        setSavedAt(null);
        count = next.length;
        synced ||= isSynced;
        if (key && isSynced && reachable !== false) save(key, next);
        settle();
      },
      error: () => {
        reachable = false;
        settle();
      },
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      sub.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  return {
    items,
    status,
    savedAt,
    retry: () => {
      setStatus('loading');
      setAttempt((a) => a + 1);
    },
  };
}

/** Shown instead of an empty state when the server couldn't be reached. */
export function OfflineNote({ what, onRetry, savedAt }: { what: string; onRetry: () => void; savedAt?: string | null }) {
  const at = savedAt ? new Date(savedAt) : null;
  const when = at
    ? `${at.toDateString() === new Date().toDateString() ? '' : `${at.toLocaleDateString('en-IN', { weekday: 'short' })} `}${at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase()}`
    : null;
  return (
    <div role="alert" className="flex items-start gap-3 rounded-2xl border border-sodium/40 bg-sodium/10 p-3.5">
      <CloudOff size={18} className="mt-0.5 shrink-0 text-sodium-ink" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">{when ? `No connection: showing what you had at ${when}` : "Can't reach Snowbear right now"}</p>
        <p className="text-muted">
          {when
            ? `Your ${what} will update once you're back online.`
            : `Your ${what} are safe; this is a connection problem. Check your internet, then try again.`}
        </p>
      </div>
      <button type="button" onClick={onRetry} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-card px-3 py-1.5 text-sm font-medium hover:border-ice">
        <RefreshCw size={14} /> Try again
      </button>
    </div>
  );
}

/** A quiet placeholder while a list loads, so the empty state doesn't flash first. */
export function Loading({ what }: { what: string }) {
  return (
    <p className="animate-pulse rounded-2xl border border-line bg-card/60 p-4 text-sm text-muted" aria-live="polite">
      Loading your {what}…
    </p>
  );
}
