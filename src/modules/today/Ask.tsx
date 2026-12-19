import { useState, type FormEvent } from 'react';
import { ArrowUp, Loader2, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { askSnowbear } from '../../lib/ask';
import { useSpeech } from '../../lib/speech';
import { Chip, cx } from '../../lib/ui';
import type { Answer, Fact } from '../../../shared/assistant';

interface Asked {
  question: string;
  answer: Answer;
  /** The facts as they stood when asked, so "From" doesn't shift as the day updates. */
  facts: Fact[];
}

/** Questions about the day, answered only from what the page already shows. */
export function AskSnowbear({
  facts,
  suggestions,
  compact = false,
  placeholder = 'Ask about your trains, air or shelters',
}: {
  facts: Fact[];
  suggestions: string[];
  /** Just the box and the answer, for the home screen's bear. */
  compact?: boolean;
  placeholder?: string;
}) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(null);
  const { speak, playing, loading } = useSpeech();

  const ask = async (q: string) => {
    const text = q.trim();
    if (!text || busy) return;
    setBusy(true);
    setQuestion(text);
    const snapshot = facts;
    const answer = await askSnowbear(text, snapshot);
    setAsked({ question: text, answer, facts: snapshot });
    setQuestion('');
    setBusy(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(question);
  };

  const reading = asked && (playing === 'answer' || loading === 'answer');
  return (
    <section className={compact ? '' : 'mt-7'} aria-labelledby={compact ? undefined : 'ask-title'} aria-label={compact ? 'Ask Snowbear' : undefined}>
      {!compact && (
        <>
          <h2 id="ask-title" className="flex items-center gap-2 text-lg font-semibold">
            <Sparkles size={17} className="text-fog" /> Ask Snowbear
          </h2>
          <p className="mt-1 text-sm text-muted">Answers come only from the numbers on this page. AI words them, and every number is checked against them.</p>
        </>
      )}

      {compact ? (
        <>
      <form
        onSubmit={submit}
        className={cx(
          'flex items-center gap-2 border bg-card focus-within:border-fog',
          compact ? 'ask-hero rounded-full border-white p-2 pl-5' : 'mt-2 rounded-2xl border-line p-1.5 pl-4',
        )}
      >
        {compact && <Sparkles size={18} className="shrink-0 text-ice" aria-hidden />}
        <label htmlFor={compact ? 'ask-home-input' : 'ask-input'} className="sr-only">
          Your question
        </label>
        <input
          id={compact ? 'ask-home-input' : 'ask-input'}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={300}
          placeholder={placeholder}
          className={cx('min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted', compact ? 'py-2.5 text-base sm:text-[17px]' : 'py-2 text-[15px]')}
          disabled={busy}
          autoComplete="off"
        />
        <button
          type="submit"
          disabled={busy || !question.trim()}
          className={cx('grid size-10 shrink-0 place-items-center bg-ink text-paper disabled:opacity-40', compact ? 'rounded-full sm:size-11' : 'rounded-xl')}
          aria-label="Ask"
        >
          {busy ? <Loader2 size={17} className="animate-spin" /> : <ArrowUp size={18} />}
        </button>
      </form>

      <div className={cx('chip-row flex gap-1.5 overflow-x-auto pb-1', compact ? 'mt-2.5' : 'mt-3')}>
        {suggestions.map((s) => (
          <Chip key={s} onClick={() => void ask(s)} disabled={busy} className="text-ink">
            {s}
          </Chip>
        ))}
      </div>

        </>
      ) : (
        <>
      <div className={cx('chip-row flex gap-1.5 overflow-x-auto pb-1', compact ? 'mt-2.5' : 'mt-3')}>
        {suggestions.map((s) => (
          <Chip key={s} onClick={() => void ask(s)} disabled={busy} className="text-ink">
            {s}
          </Chip>
        ))}
      </div>

      <form
        onSubmit={submit}
        className={cx(
          'flex items-center gap-2 border bg-card focus-within:border-fog',
          compact ? 'ask-hero rounded-full border-white p-2 pl-5' : 'mt-2 rounded-2xl border-line p-1.5 pl-4',
        )}
      >
        {compact && <Sparkles size={18} className="shrink-0 text-ice" aria-hidden />}
        <label htmlFor={compact ? 'ask-home-input' : 'ask-input'} className="sr-only">
          Your question
        </label>
        <input
          id={compact ? 'ask-home-input' : 'ask-input'}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={300}
          placeholder={placeholder}
          className={cx('min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted', compact ? 'py-2.5 text-base sm:text-[17px]' : 'py-2 text-[15px]')}
          disabled={busy}
          autoComplete="off"
        />
        <button
          type="submit"
          disabled={busy || !question.trim()}
          className={cx('grid size-10 shrink-0 place-items-center bg-ink text-paper disabled:opacity-40', compact ? 'rounded-full sm:size-11' : 'rounded-xl')}
          aria-label="Ask"
        >
          {busy ? <Loader2 size={17} className="animate-spin" /> : <ArrowUp size={18} />}
        </button>
      </form>

        </>
      )}
      {asked && (
        <div className="mt-3 rounded-2xl border border-line bg-card p-4" aria-live="polite">
          <p className="text-sm text-muted">{asked.question}</p>
          <p className="mt-1.5 text-[15px] leading-relaxed">{asked.answer.answer}</p>
          {asked.answer.by === 'model' && asked.answer.facts.length > 0 && (
            <div className="mt-3 border-t border-line pt-3">
              <p className="text-xs font-medium text-muted">From</p>
              <ul className="mt-1 space-y-1 text-xs text-muted">
                {asked.answer.facts.map((i) => (
                  <li key={i} className="flex gap-1.5">
                    <span aria-hidden>·</span>
                    {asked.facts[i]?.text}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="text-xs text-muted">
              {asked.answer.by === 'model' ? 'Worded by Claude on Amazon Bedrock, numbers checked' : "In Snowbear's own words"}
            </p>
            <button
              type="button"
              onClick={() => void speak('answer', asked.answer.answer)}
              className={cx(
                'inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs',
                reading ? 'border-ink bg-ink text-paper' : 'border-line text-ink hover:border-fog',
              )}
              aria-label={reading ? 'Stop reading the answer' : 'Listen to the answer'}
            >
              {loading === 'answer' ? <Loader2 size={13} className="animate-spin" /> : reading ? <VolumeX size={13} /> : <Volume2 size={13} />}
              {reading ? 'Stop' : 'Listen'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
