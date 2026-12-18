import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, BellRing, Check, Eye, Hand, MessageCircle, Play, Sun, Timer, Volume2, X } from 'lucide-react';
import type { StructuredRecipe } from '../../../shared/recipe';
import { findTimers } from '../../../shared/kitchen';
import { mediaUrl } from '../../lib/amplify';
import { dictationSupported, useDictation } from '../../lib/dictation';
import { Button, cx } from '../../lib/ui';
import { questionsFor, whatsappLink } from './RecipeSheet';

interface RunningTimer {
  id: number;
  label: string;
  step: number;
  endsAt: number;
  total: number;
  rang?: boolean;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;

/** Three soft beeps from the speaker, no audio file needed. */
function chime() {
  try {
    const ctx = new AudioContext();
    [0, 0.35, 0.7].forEach((at) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.28);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + at);
      o.stop(ctx.currentTime + at + 0.3);
    });
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    /* no audio available */
  }
  navigator.vibrate?.([200, 100, 200]);
}

function speak(text: string) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  // Devanagari reads better with a Hindi voice.
  u.lang = /[ऀ-ॿ]/.test(text) ? 'hi-IN' : 'en-IN';
  u.rate = 0.92;
  speechSynthesis.speak(u);
}

/** Keep the screen on while cooking, where the browser allows it. */
function useWakeLock() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void>; addEventListener: (e: string, f: () => void) => void }> } };
    if (!nav.wakeLock) return;
    let lock: Awaited<ReturnType<NonNullable<typeof nav.wakeLock>['request']>> | null = null;
    let alive = true;
    const grab = async () => {
      try {
        lock = await nav.wakeLock!.request('screen');
        if (!alive) return void lock.release();
        setOn(true);
        lock.addEventListener('release', () => setOn(false));
      } catch {
        setOn(false);
      }
    };
    void grab();
    const vis = () => document.visibilityState === 'visible' && void grab();
    document.addEventListener('visibilitychange', vis);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', vis);
      void lock?.release();
    };
  }, []);
  return on;
}

// Spoken commands, in English and Hinglish.
const COMMANDS: [RegExp, 'next' | 'back' | 'repeat' | 'timer' | 'quiet'][] = [
  [/\b(next|aage|aagey|agla|next step|aage chalo)\b/i, 'next'],
  [/\b(back|previous|peeche|pichla|wapas)\b/i, 'back'],
  [/\b(repeat|again|dobara|phir se|read)\b/i, 'repeat'],
  [/\b(timer|start timer|time lagao)\b/i, 'timer'],
  [/\b(stop|quiet|ruko|chup|bas)\b/i, 'quiet'],
];

/**
 * One step per screen, big enough to read from the stove. Screen 0 is the
 * shopping and asking list; the rest are the steps. Timers found in a step
 * can be started with one tap and ring even after you move on.
 */
export function CookMode({ recipe, cook, videoKey, onClose }: { recipe: StructuredRecipe; cook?: string | null; videoKey?: string | null; onClose: () => void }) {
  const [at, setAt] = useState(0);
  const [have, setHave] = useState<Set<number>>(new Set());
  const [src, setSrc] = useState<string | null>(null);
  const [timers, setTimers] = useState<RunningTimer[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [handsFree, setHandsFree] = useState(false);
  const [heard, setHeard] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const awake = useWakeLock();
  const total = recipe.steps.length;
  const step = at > 0 ? recipe.steps[at - 1] : null;
  const stepTimers = step ? findTimers(step.instruction) : [];
  const who = cook || 'the cook';
  const questions = questionsFor(recipe);

  const go = useCallback((n: number) => setAt(Math.max(0, Math.min(total, n))), [total]);

  const readStep = useCallback(
    (s = step) => {
      if (!s) return;
      speak([`Step ${s.order}. ${s.instruction}`, ...s.cues.map((c) => `Look for: ${c}`)].join('. '));
    },
    [step],
  );

  const startTimer = useCallback(
    (label: string, seconds: number) => {
      setTimers((ts) => [...ts, { id: Date.now() + Math.random(), label, step: at, endsAt: Date.now() + seconds * 1000, total: seconds }]);
    },
    [at],
  );

  // Tick once a second while any timer runs; ring each one once.
  useEffect(() => {
    if (!timers.some((x) => !x.rang)) return;
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      setTimers((ts) =>
        ts.map((x) => {
          if (!x.rang && t >= x.endsAt) {
            chime();
            speak(`Timer done: ${x.label}, step ${x.step}.`);
            return { ...x, rang: true };
          }
          return x;
        }),
      );
    }, 500);
    return () => clearInterval(id);
  }, [timers]);

  useEffect(() => {
    if (videoKey) void mediaUrl(videoKey).then(setSrc);
  }, [videoKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'ArrowRight') go(at + 1);
      if (e.key === 'ArrowLeft') go(at - 1);
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [at, go, onClose]);

  useEffect(() => () => speechSynthesis?.cancel(), []);

  // Hands-free: listen for commands, and read each new step aloud.
  const latest = useRef({ at, stepTimers, readStep, startTimer });
  latest.current = { at, stepTimers, readStep, startTimer };
  const listener = useDictation((text) => {
    const hit = COMMANDS.find(([re]) => re.test(text));
    if (!hit) return;
    setHeard(text);
    const cur = latest.current;
    if (hit[1] === 'next') go(cur.at + 1);
    if (hit[1] === 'back') go(cur.at - 1);
    if (hit[1] === 'repeat') cur.readStep();
    if (hit[1] === 'quiet') speechSynthesis?.cancel();
    if (hit[1] === 'timer' && cur.stepTimers[0]) cur.startTimer(cur.stepTimers[0].label, cur.stepTimers[0].seconds);
  });
  useEffect(() => {
    if (handsFree && !listener.listening) listener.start('en-IN');
    if (!handsFree && listener.listening) listener.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handsFree]);
  useEffect(() => {
    if (handsFree && step) readStep(step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, handsFree]);

  const watch = () => {
    if (!video.current || step?.startSec == null) return;
    video.current.currentTime = step.startSec;
    void video.current.play();
  };

  // Rendered at the top of the page so the app's rail and bars can't sit over it.
  return createPortal(
    <div role="dialog" aria-modal aria-label={`Cooking ${recipe.title}`} className="page-in fixed inset-0 z-[1300] flex flex-col bg-paper">
      <header className="glass flex items-center gap-3 border-b border-white px-4 py-3">
        <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-frost hover:text-ink" aria-label="Close cook mode">
          <X size={20} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{recipe.title}</p>
          <p className="text-xs text-muted">{at === 0 ? 'Before you start' : `Step ${at} of ${total}`}</p>
        </div>
        {awake && (
          <span className="hidden items-center gap-1 text-xs text-muted sm:flex" title="The screen stays on while you cook">
            <Sun size={14} /> Screen stays on
          </span>
        )}
        {dictationSupported && (
          <button
            type="button"
            aria-pressed={handsFree}
            onClick={() => setHandsFree((v) => !v)}
            className={cx('inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors', handsFree ? 'btn-ice border-transparent text-white' : 'border-line bg-card text-ink hover:border-ice')}
          >
            <Hand size={15} /> Hands-free
          </button>
        )}
      </header>

      {handsFree && (
        <p className="reveal bg-frost px-4 py-2 text-center text-sm text-ink">
          {listener.listening ? (
            <>
              Listening. Say <b>“next”</b> or <b>“agla”</b>, <b>“back”</b>, <b>“repeat”</b>, <b>“timer”</b> or <b>“stop”</b>.
              {heard && <span className="text-muted"> Heard: “{heard}”</span>}
            </>
          ) : (
            (listener.error ?? 'Starting the microphone…')
          )}
        </p>
      )}

      {/* progress */}
      <div className="flex gap-1 px-4 pt-3">
        {Array.from({ length: total + 1 }, (_, i) => (
          <button
            key={i}
            onClick={() => go(i)}
            aria-label={i === 0 ? 'Ingredients' : `Step ${i}`}
            className={cx('h-1.5 flex-1 rounded-full transition-colors duration-300', i <= at ? 'bg-ice' : 'bg-line')}
          />
        ))}
      </div>

      {timers.length > 0 && (
        <div className="flex flex-wrap gap-2 px-4 pt-3">
          {timers.map((x) => {
            const left = Math.ceil((x.endsAt - now) / 1000);
            return (
              <span
                key={x.id}
                className={cx(
                  'reveal inline-flex items-center gap-2 rounded-full border py-1 pr-1 pl-3 text-sm tabular-nums',
                  x.rang ? 'animate-pulse border-sodium bg-sodium/15 font-semibold text-sodium-ink' : 'border-line bg-card',
                )}
              >
                {x.rang ? <BellRing size={14} /> : <Timer size={14} className="text-ice" />}
                {x.rang ? `Step ${x.step}: done` : `${mmss(left)}, step ${x.step}`}
                <button onClick={() => setTimers((ts) => ts.filter((y) => y.id !== x.id))} className="rounded-full p-1 hover:bg-frost" aria-label="Dismiss timer">
                  <X size={13} />
                </button>
              </span>
            );
          })}
        </div>
      )}

      <main key={at} className="page-in mx-auto w-full max-w-2xl flex-1 overflow-y-auto px-5 py-6">
        {src && <video ref={video} src={src} controls playsInline className={cx('mb-5 w-full rounded-2xl bg-ink', at === 0 && 'hidden')} />}

        {at === 0 ? (
          <>
            <h2 className="board text-4xl">What you need</h2>
            {recipe.servings && <p className="mt-1 text-muted">Serves {recipe.servings}</p>}
            <ul className="mt-5 space-y-1">
              {recipe.ingredients.map((ing, i) => (
                <li key={i}>
                  <button
                    onClick={() => setHave((s) => (s.has(i) ? new Set([...s].filter((x) => x !== i)) : new Set(s).add(i)))}
                    className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-white"
                  >
                    <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors', have.has(i) ? 'border-ice bg-ice text-white' : 'border-fog bg-white')}>
                      {have.has(i) && <Check size={15} />}
                    </span>
                    <span className={cx('flex-1 text-lg', have.has(i) && 'text-muted line-through')}>{ing.item}</span>
                    <span className={cx('text-right', ing.vague ? 'font-semibold text-sodium-ink' : 'text-muted')}>{ing.amount ?? 'ask'}</span>
                  </button>
                </li>
              ))}
            </ul>

            {questions.length > 0 && (
              <section className="mt-8 rounded-2xl border border-sodium/40 bg-sodium/10 p-5">
                <h3 className="text-lg font-semibold">Questions for {who}</h3>
                <p className="mt-1 text-sm text-muted">The amounts said as “thoda sa” or “andaaz se”. Ask before you start.</p>
                <ul className="mt-3 list-disc space-y-1.5 pl-5">
                  {questions.map((q) => (
                    <li key={q}>{q}</li>
                  ))}
                </ul>
                <a
                  className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold hover:border-ice"
                  href={whatsappLink(recipe)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <MessageCircle size={16} /> Send to {who}
                </a>
              </section>
            )}
          </>
        ) : (
          step && (
            <>
              <p className="board text-[64px] text-fog">{step.order}</p>
              <p className="mt-2 text-2xl leading-snug font-medium sm:text-3xl">{step.instruction}</p>

              {step.cues.length > 0 && (
                <div className="mt-6 flex gap-3 rounded-2xl bg-ink p-5 text-paper">
                  <Eye size={22} className="mt-0.5 shrink-0 text-sodium" />
                  <div>
                    <p className="text-sm text-paper/70">Look for</p>
                    {step.cues.map((c) => (
                      <p key={c} className="mt-1 text-xl leading-snug">
                        {c}
                      </p>
                    ))}
                  </div>
                </div>
              )}

              {step.askTheCook.length > 0 && (
                <p className="mt-5 flex flex-wrap items-center gap-2 text-base">
                  <span className="text-muted">Ask {who} how much:</span>
                  {step.askTheCook.map((q) => (
                    <span key={q} className="rounded-full bg-sodium/15 px-3 py-1 font-semibold text-sodium-ink">
                      “{q}”
                    </span>
                  ))}
                </p>
              )}

              <div className="mt-6 flex flex-wrap gap-2">
                {stepTimers.map((tm) => (
                  <Button key={tm.label} onClick={() => startTimer(tm.label, tm.seconds)}>
                    <Timer size={16} /> Start {tm.label} timer
                  </Button>
                ))}
                <Button variant="ghost" onClick={() => readStep()}>
                  <Volume2 size={16} /> Read aloud
                </Button>
                {src && step.startSec != null && (
                  <Button variant="ghost" onClick={watch}>
                    <Play size={16} /> Watch this step
                  </Button>
                )}
              </div>
            </>
          )
        )}
      </main>

      <footer className="glass flex gap-3 border-t border-white px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
        <Button variant="ghost" className="min-h-12 flex-1" disabled={at === 0} onClick={() => go(at - 1)}>
          <ArrowLeft size={18} /> Back
        </Button>
        {at < total ? (
          <Button className="min-h-12 flex-[2]" onClick={() => go(at + 1)}>
            {at === 0 ? 'Start cooking' : 'Next step'} <ArrowRight size={18} />
          </Button>
        ) : (
          <Button className="min-h-12 flex-[2]" onClick={onClose}>
            Done <Check size={18} />
          </Button>
        )}
      </footer>
    </div>,
    document.body,
  );
}
