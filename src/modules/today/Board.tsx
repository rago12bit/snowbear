import { Fragment, useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { BoardRow, BoardTab } from '../../../shared/board';
import type { PageProps } from '../../lib/nav';
import { cx } from '../../lib/ui';

const MIN = 60_000;
const OPEN: Record<BoardTab, string> = { fog: 'Open Fog Watch', air: 'Open Clear Air', relief: 'Open Blanket Run' };

const clockOf = (ms: number) => new Date(ms).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
const dayOf = (ms: number, now: number) => Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);

function countdown(ms: number, now: number) {
  const min = Math.round((ms - now) / MIN);
  if (min <= 5) return 'Now';
  if (min < 60) return `in ${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `in ${h} h${m >= 5 && h < 10 ? ` ${m} min` : ''}`;
}

/**
 * The day as a station departures board: one line per thing, in the order it
 * happens. Tapping a line moves the map to that moment and opens its details.
 */
export function DepartureBoard({
  title,
  summary,
  rows,
  start,
  mapAt,
  loading,
  goTo,
  onPick,
}: {
  title: string;
  /** The day in one sentence. */
  summary: string;
  rows: BoardRow[];
  /** When the page opened: the map's "now". */
  start: number;
  /** The moment the map is showing, ms. */
  mapAt: number;
  loading: boolean;
  goTo: PageProps['goTo'];
  onPick: (row: BoardRow) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const [open, setOpen] = useState<string | null>(null);

  // Where the map's moment falls on the board, when it's been moved ahead.
  const scrubbed = mapAt - start > 10 * MIN;
  const lineBefore = scrubbed ? rows.findIndex((r) => r.at >= mapAt - MIN) : -1;

  return (
    <section aria-labelledby="board-title" className="departures overflow-hidden rounded-3xl">
      <header className="departures-pad pb-4 pt-5 lg:pb-5 lg:pt-7">
        <div className="flex items-baseline justify-between gap-3">
          <h1 id="board-title" className="board text-4xl lg:text-5xl">
            {title}
          </h1>
          <span className="board departures-dim text-lg" aria-label={`Time now ${clockOf(now)}`}>
            {clockOf(now)}
          </span>
        </div>
        {summary && <p className="departures-lede mt-2 max-w-[60ch] text-base leading-relaxed lg:text-lg">{summary}</p>}
      </header>
      <div className="departures-head departures-grid departures-pad pb-1.5 text-xs" aria-hidden>
        <span>Time</span>
        <span>What and where</span>
        <span className="text-right">Status</span>
      </div>

      {rows.length === 0 ? (
        <p className="departures-dim departures-pad py-5 text-sm">
          {loading ? 'Loading your day…' : 'Nothing on the board yet. Add a journey, a ground you play at, or help a shelter, and it shows here in time order.'}
        </p>
      ) : (
        <ol className="departures-rows">
          {rows.map((r, i) => {
            const isOpen = open === r.id;
            const days = dayOf(r.at, now);
            const past = scrubbed && !isOpen && r.at < mapAt - MIN && !(r.until && r.until > mapAt);
            const soon = r.at <= now + 5 * MIN;
            return (
              <Fragment key={r.id}>
                {i === lineBefore && <MapLine at={mapAt} />}
                <li className={cx('departures-row', past && 'is-past', isOpen && 'is-open')} style={{ ['--i' as string]: i }}>
                  <button
                    type="button"
                    className="departures-grid departures-pad w-full items-start py-2.5 text-left lg:py-3"
                    aria-expanded={isOpen}
                    onClick={() => {
                      setOpen(isOpen ? null : r.id);
                      onPick(r);
                    }}
                  >
                    <span className="flap block">
                      <span className="board block text-lg lg:text-xl">{soon ? 'Now' : clockOf(r.at).replace(':00', '')}</span>
                      <span className="departures-dim block text-xs">{soon ? (r.until ? `till ${clockOf(r.until).replace(':00', '')}` : '') : days === 1 ? 'Tomorrow' : days > 1 ? 'Later' : countdown(r.at, now)}</span>
                    </span>
                    <span className="flap block min-w-0">
                      <span className="board block truncate text-lg lg:text-xl">{r.what}</span>
                      <span className="departures-dim block truncate text-sm">{r.where}</span>
                    </span>
                    <span className="flap flex items-center gap-1.5 justify-self-end pt-0.5">
                      <span className={cx('departures-lamp', `tone-${r.tone}`)} aria-hidden />
                      <span className={cx('board departures-status text-sm', `tone-${r.tone}`)}>{r.status}</span>
                      <ChevronDown size={14} className={cx('departures-dim shrink-0 transition-transform', isOpen && 'rotate-180')} aria-hidden />
                    </span>
                  </button>
                  {isOpen && (
                    <div className="departures-note pb-3.5 pr-5">
                      <p className="text-sm leading-relaxed">{r.note}</p>
                      <button type="button" className="departures-go mt-2.5 rounded-full px-3.5 py-1.5 text-sm font-semibold" onClick={() => goTo(r.tab)}>
                        {OPEN[r.tab]}
                      </button>
                    </div>
                  )}
                </li>
              </Fragment>
            );
          })}
          {scrubbed && lineBefore === -1 && <MapLine at={mapAt} />}
        </ol>
      )}
      <p className="departures-dim departures-pad border-t border-white/10 py-3 text-xs">Tap a line to see that moment on the map.</p>
    </section>
  );
}

function MapLine({ at }: { at: number }) {
  return (
    <li className="departures-mapline departures-pad flex items-center gap-2 py-1 text-xs" aria-label={`The map is showing ${clockOf(at)}`}>
      <span className="h-px flex-1" />
      Map at {clockOf(at).replace(':00', '')}
      <span className="h-px flex-1" />
    </li>
  );
}
