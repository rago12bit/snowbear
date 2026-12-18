import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from './ui';
import { useT } from './i18n';

export function useIsDesktop() {
  const query = '(min-width: 1024px)';
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return match;
}

/** A plain scrolling page, for screens without a map. */
export function Screen({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('mx-auto w-full max-w-5xl px-4 py-6 lg:px-8 lg:py-10', className)}>{children}</div>;
}

const SNAPS = { peek: 0.34, half: 0.58, full: 0.9 } as const;
type Snap = keyof typeof SNAPS;

/**
 * Map-first screen. Phone: the map fills the screen and a sheet slides up
 * over it (drag the handle, or tap it to step through heights). Desktop:
 * the map on the left, the panel on the right.
 */
export function MapSheet({
  map,
  overlay,
  floor,
  children,
  initial = 'half',
}: {
  /** Render prop so the map can leave room for the sheet when fitting. */
  map: (padBottom: number) => ReactNode;
  /** Floats over the top of the map: headline, layer chips. */
  overlay?: ReactNode;
  /** Sits at the bottom of the visible map, riding just above the sheet. */
  floor?: ReactNode;
  children: ReactNode;
  initial?: Snap;
}) {
  const desktop = useIsDesktop();
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [boxH, setBoxH] = useState(600);
  const [snap, setSnap] = useState<Snap>(initial);
  const [drag, setDrag] = useState<number | null>(null);
  const start = useRef<{ y: number; h: number } | null>(null);

  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setBoxH(e.contentRect.height));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [desktop]);

  if (desktop) {
    return (
      <div className="grid min-h-0 flex-1 grid-cols-[1fr_440px]">
        <div className="relative min-w-0">
          {map(40)}
          {overlay && <div className="pointer-events-none absolute inset-x-0 top-0 z-[500] p-4">{overlay}</div>}
          {floor && <div className="absolute inset-x-6 bottom-6 z-[500]">{floor}</div>}
        </div>
        <aside className="glass min-h-0 overflow-y-auto border-l border-white/80 px-6 py-7">{children}</aside>
      </div>
    );
  }

  const height = drag ?? SNAPS[snap] * boxH;
  const order: Snap[] = ['peek', 'half', 'full'];

  const onDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    start.current = { y: e.clientY, h: height };
  };
  const onMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    const h = start.current.h + (start.current.y - e.clientY);
    setDrag(Math.max(SNAPS.peek * boxH * 0.6, Math.min(SNAPS.full * boxH, h)));
  };
  const onUp = (e: React.PointerEvent) => {
    if (!start.current) return;
    const moved = Math.abs(start.current.y - e.clientY) > 6;
    start.current = null;
    if (!moved) {
      // A tap steps up, and wraps back down from full.
      setSnap(order[(order.indexOf(snap) + 1) % order.length]);
    } else if (drag !== null) {
      const frac = drag / boxH;
      setSnap(order.reduce((a, b) => (Math.abs(SNAPS[b] - frac) < Math.abs(SNAPS[a] - frac) ? b : a)));
    }
    setDrag(null);
  };

  return (
    <div
      ref={box}
      className={cx('map-sheet relative min-h-[calc(100dvh-112px)] flex-1 overflow-hidden', drag === null && 'settled')}
      style={{ '--sheet-h': `${height}px` } as React.CSSProperties}
    >
      <div className="absolute inset-0">{map(SNAPS[initial] * boxH + 20)}</div>
      {overlay && <div className="pointer-events-none absolute inset-x-0 top-0 z-[500] p-3">{overlay}</div>}
      {floor && (
        <div
          className={cx('absolute inset-x-3 z-[550]', drag === null && 'transition-[bottom] duration-300 ease-out')}
          style={{ bottom: height + 22, opacity: height > boxH * 0.75 ? 0 : 1 }}
        >
          {floor}
        </div>
      )}
      <section
        className={cx(
          'glass glass-strong absolute inset-x-0 bottom-0 z-[600] flex flex-col rounded-t-[22px] border-t border-white shadow-[0_-10px_30px_rgb(15_33_64/0.12)]',
          drag === null && 'transition-[height] duration-300 ease-out',
        )}
        style={{ height }}
      >
        <button
          aria-label={t(`Panel ${snap}; tap to resize`, 'पैनल; आकार बदलने के लिए टैप करें')}
          className="flex h-7 shrink-0 cursor-grab touch-none items-center justify-center active:cursor-grabbing"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => {
            start.current = null;
            setDrag(null);
          }}
        >
          <span className="h-1.5 w-10 rounded-full bg-line" />
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6">{children}</div>
      </section>
    </div>
  );
}

/** The one-line headline that floats on the map. */
export function Headline({ children, tone }: { children: ReactNode; tone?: 'go' | 'stop' | 'sodium' }) {
  return (
    <div className="pointer-events-auto inline-flex max-w-[calc(100%-8px)] items-center gap-2.5 rounded-2xl border border-line bg-card/95 px-3.5 py-2.5 shadow-[0_6px_20px_rgb(15_33_64/0.10)] backdrop-blur">
      {tone && (
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{
            background: `var(--color-${tone})`,
            boxShadow: `0 0 10px var(--color-${tone})`,
          }}
        />
      )}
      <div className="min-w-0 text-base leading-snug">{children}</div>
    </div>
  );
}
