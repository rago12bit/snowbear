import { useEffect, useState } from 'react';
import { CloudOff, RefreshCw } from 'lucide-react';

export type LiveStatus = 'loading' | 'ready' | 'offline';

type Observable<T> = {
  subscribe: (o: { next: (v: { items: T[]; isSynced: boolean }) => void; error?: (e: unknown) => void }) => { unsubscribe: () => void };
};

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
): { items: T[]; status: LiveStatus; retry: () => void } {
  const [items, setItems] = useState<T[]>([]);
  const [status, setStatus] = useState<LiveStatus>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    let synced = false;
    let reachable: boolean | null = null;
    let count = 0;
    const settle = () => {
      if (!alive) return;
      if (count > 0) return setStatus('ready');
      if (reachable === false) return setStatus('offline');
      if (reachable && synced) setStatus('ready');
    };
    const timer = setTimeout(() => alive && (reachable !== true || !synced) && count === 0 && setStatus('offline'), GIVE_UP_MS);
    check()
      .then((r) => (reachable = !(r.errors && r.errors.length)))
      .catch(() => (reachable = false))
      .finally(settle);
    const sub = make().subscribe({
      next: ({ items: next, isSynced }) => {
        setItems([...next]);
        count = next.length;
        synced ||= isSynced;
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
    retry: () => {
      setStatus('loading');
      setAttempt((a) => a + 1);
    },
  };
}

/** Shown instead of an empty state when the server couldn't be reached. */
export function OfflineNote({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-2xl border border-sodium/40 bg-sodium/10 p-3.5">
      <CloudOff size={18} className="mt-0.5 shrink-0 text-sodium-ink" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">Can't reach Snowbear right now</p>
        <p className="text-muted">Your {what} are safe; this is a connection problem. Check your internet, then try again.</p>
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
