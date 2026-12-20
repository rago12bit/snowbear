import { ChevronDown } from 'lucide-react';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** Signal colours: what each status glows as. */
export const SIGNAL = {
  safe: '#2f8a5f',
  tight: '#e0921f',
  missed: '#cf4a3c',
  neutral: '#8a9bb0',
} as const;
export type Tone = keyof typeof SIGNAL;

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('rounded-2xl border border-line bg-card p-4 shadow-[0_10px_30px_-18px_rgb(27_79_163/0.35)]', className)}>{children}</div>;
}

export function PageHeader({ title, lede, action }: { title: string; lede?: string; action?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="board text-4xl text-ink">{title}</h1>
        {lede && <p className="mt-2 max-w-[62ch] text-base leading-relaxed text-muted">{lede}</p>}
      </div>
      {action}
    </div>
  );
}

/** A status lamp. Glows when it matters; sits dim when neutral. */
export function Signal({ tone, size = 10, pulse }: { tone: Tone; size?: number; pulse?: boolean }) {
  const c = SIGNAL[tone];
  return (
    <span
      aria-hidden
      className={cx('inline-block shrink-0 rounded-full', pulse && 'animate-pulse')}
      style={{ width: size, height: size, background: c, boxShadow: tone === 'neutral' ? 'none' : `0 0 ${size}px ${c}` }}
    />
  );
}

/** The one-line verdict, set like a departure board. */
export function Board({ tone, children, sub }: { tone: Tone; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-2">
        <Signal tone={tone} size={12} />
      </span>
      <div>
        <p className="board text-2xl text-ink sm:text-3xl">{children}</p>
        {sub && <p className="mt-1.5 text-sm text-muted">{sub}</p>}
      </div>
    </div>
  );
}

export function Button({
  variant = 'primary',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger' | 'quiet' }) {
  return (
    <button
      {...props}
      className={cx(
        'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 text-base font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        variant === 'primary' && 'btn-ice text-white',
        variant === 'ghost' && 'border border-line bg-card text-ink hover:border-ice/50 hover:bg-frost/40',
        variant === 'danger' && 'border border-stop/50 text-stop hover:bg-stop/10',
        variant === 'quiet' && 'text-muted hover:text-ink',
        className,
      )}
    />
  );
}

/** A pill you can toggle; used for layers, quick picks and amounts. */
export function Chip({
  active,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      type="button"
      // A chip in a radio group says so with aria-checked instead.
      aria-pressed={props.role === 'radio' ? undefined : active}
      {...props}
      className={cx(
        'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm transition-colors',
        active ? 'border-ink bg-ink text-paper' : 'border-line bg-card/95 text-muted hover:text-ink',
        className,
      )}
    />
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1.5 block font-medium text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

const inputClass =
  'w-full min-h-10 rounded-xl border border-line bg-card px-3 py-2 text-base text-ink placeholder:text-muted/60 outline-none transition-[border-color,box-shadow] focus:border-ice focus:ring-3 focus:ring-ice/15';

export const Input = (props: InputHTMLAttributes<HTMLInputElement>) => (
  <input {...props} className={cx(inputClass, props.className)} />
);

export const TextArea = (props: TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <textarea {...props} className={cx(inputClass, 'min-h-32 leading-relaxed', props.className)} />
);

export const Select = (props: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...props} className={cx(inputClass, props.className)} />
);

const tones = {
  safe: 'bg-go/10 text-go',
  tight: 'bg-sodium/15 text-sodium-ink',
  missed: 'bg-stop/10 text-stop',
  neutral: 'bg-frost text-ink',
  muted: 'bg-paper text-muted',
} as const;

export function Badge({ tone = 'neutral', children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return <span className={cx('inline-block rounded-full px-2.5 py-0.5 text-xs font-medium', tones[tone])}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-fog/60 bg-white/50 p-5 text-center text-sm text-muted">{children}</div>;
}

export function ErrorNote({ message }: { message?: string | null }) {
  if (!message) return null;
  return <p className="rounded-xl bg-stop/10 px-3 py-2 text-sm text-stop">{message}</p>;
}

/** Small source-and-freshness line under any number. */
export function Source({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted">{children}</p>;
}

/** <input type="datetime-local"> value for a Date, in the browser's local time. */
export function toLocalInput(d: Date): string {
  const off = d.getTimezoneOffset() * 60_000;
  return new Date(d.getTime() - off).toISOString().slice(0, 16);
}

export const clock = (iso?: string | null) =>
  iso
    ? new Date(iso)
        .toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })
        .toUpperCase()
    : '—';

export const ago = (iso?: string | null) => {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};

/** Extras folded away under the main answer: closed until asked for. */
export function More({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <details className={cx('group/more mt-4 rounded-2xl border border-line bg-card/70', className)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 text-sm font-semibold">
        {label}
        <ChevronDown size={16} className="shrink-0 text-muted transition-transform group-open/more:rotate-180" aria-hidden />
      </summary>
      <div className="border-t border-line px-4 pb-4">{children}</div>
    </details>
  );
}
