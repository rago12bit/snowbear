import { useMemo, useState, type ReactNode } from 'react';
import { Combobox, ComboboxInput, ComboboxOption, ComboboxOptions, Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react';
import { Check, ChevronsUpDown, Search, TrainFront } from 'lucide-react';
import { searchTrains, useRailData, type TrainRow } from './rail';
import { useT } from './i18n';
import { cx } from './ui';

const field =
  'flex w-full min-h-11 items-center gap-2 rounded-xl border border-line bg-card px-3 text-left text-base text-ink outline-none transition-[border-color,box-shadow] duration-200 focus-within:border-ice data-[focus]:border-ice data-[open]:border-ice data-[open]:shadow-[0_0_0_3px_rgb(42_111_211/0.15)]';
const panel =
  'z-[1300] max-h-72 w-[var(--button-width)] overflow-y-auto rounded-xl border border-line bg-card p-1 shadow-[0_12px_32px_rgb(15_33_64/0.16)] outline-none [--anchor-gap:6px] origin-top transition duration-150 ease-out data-[closed]:scale-[0.98] data-[closed]:opacity-0';
const row = 'group flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-base select-none data-[focus]:bg-frost/70 data-[disabled]:cursor-default data-[disabled]:opacity-40';

export interface Option<T> {
  value: T;
  label: string;
  sub?: string;
  disabled?: boolean;
}

/** One dropdown look for every choice in the app: stations, dates, kinds. */
export function Select<T>({
  value,
  onChange,
  options,
  placeholder,
  label,
  disabled,
}: {
  value: T | null;
  onChange: (v: T) => void;
  options: Option<T>[];
  placeholder?: string;
  label?: string;
  disabled?: boolean;
}) {
  const current = options.find((o) => o.value === value);
  return (
    <Listbox value={value ?? null} onChange={(v: T | null) => v !== null && onChange(v)} disabled={disabled}>
      <ListboxButton aria-label={label} className={cx(field, 'focus-visible:outline-none disabled:opacity-50')}>
        <span className="min-w-0 flex-1">
          <span className={cx('block truncate', !current && 'text-muted')}>{current?.label ?? placeholder}</span>
          {current?.sub && <span className="block truncate text-xs text-muted">{current.sub}</span>}
        </span>
        <ChevronsUpDown size={16} className="shrink-0 text-muted" aria-hidden />
      </ListboxButton>
      <ListboxOptions anchor="bottom start" transition className={panel}>
        {options.map((o, i) => (
          <ListboxOption key={i} value={o.value} disabled={o.disabled} className={row}>
            <Check size={16} className="mt-1 shrink-0 opacity-0 group-data-[selected]:opacity-100" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{o.label}</span>
              {o.sub && <span className="block truncate text-xs text-muted">{o.sub}</span>}
            </span>
          </ListboxOption>
        ))}
      </ListboxOptions>
    </Listbox>
  );
}

/** Type a number or a name; pick the train from the timetable. */
export function TrainPicker({ value, onChange, placeholder }: { value: TrainRow | null; onChange: (t: TrainRow | null) => void; placeholder?: string }) {
  const t = useT();
  const rail = useRailData();
  const [query, setQuery] = useState('');
  const results = useMemo(() => (rail ? searchTrains(rail.index, rail.stations, query) : []), [rail, query]);
  const name = (code: string) => rail?.stations[code]?.[0] ?? code;
  return (
    <Combobox value={value} onChange={onChange} onClose={() => setQuery('')} immediate>
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" aria-hidden />
        <ComboboxInput
          aria-label={t('Train number or name', 'ट्रेन नंबर या नाम')}
          className={cx(field, 'pl-9 placeholder:text-muted/70 focus:border-ice focus:shadow-[0_0_0_3px_rgb(42_111_211/0.15)] focus-visible:outline-none')}
          displayValue={(r: TrainRow | null) => (r ? `${r[0]}  ${r[1]}` : '')}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={placeholder ?? t('Train number or name, e.g. 12560', 'ट्रेन नंबर या नाम, जैसे 12560')}
          inputMode="search"
          autoComplete="off"
        />
      </div>
      <ComboboxOptions anchor="bottom start" transition className={cx(panel, 'w-[var(--input-width)]', query.trim() === '' && 'hidden')}>
        {!rail && <Note>{t('Loading the timetable…', 'समय सारणी लोड हो रही है…')}</Note>}
        {rail && results.length === 0 && <Note>{t('No train found. Check the number, or enter the trip by hand below.', 'कोई ट्रेन नहीं मिली। नंबर जाँचें, या नीचे हाथ से भरें।')}</Note>}
        {results.map((r) => (
          <ComboboxOption key={r[0]} value={r} className={row}>
            <TrainFront size={16} className="mt-1 shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate">
                <span className="font-semibold tabular-nums">{r[0]}</span> <span className="font-medium">{r[1]}</span>
              </span>
              <span className="block truncate text-xs text-muted">
                {name(r[2])} {t('to', 'से')} {name(r[3])}
              </span>
            </span>
          </ComboboxOption>
        ))}
      </ComboboxOptions>
    </Combobox>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="px-3 py-2.5 text-sm text-muted">{children}</p>;
}
