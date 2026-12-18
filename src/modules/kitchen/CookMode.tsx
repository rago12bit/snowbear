import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Eye, MessageCircle, Play, Volume2, X } from 'lucide-react';
import type { StructuredRecipe } from '../../../shared/recipe';
import { mediaUrl } from '../../lib/amplify';
import { Button, cx } from '../../lib/ui';
import { useT } from '../../lib/i18n';

/**
 * One step per screen, big enough to read from the stove. Screen 0 is the
 * shopping and asking list; the rest are the steps.
 */
export function CookMode({
  recipe,
  cook,
  videoKey,
  onClose,
}: {
  recipe: StructuredRecipe;
  cook?: string | null;
  videoKey?: string | null;
  onClose: () => void;
}) {
  const t = useT();
  const [at, setAt] = useState(0);
  const [have, setHave] = useState<Set<number>>(new Set());
  const [src, setSrc] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const total = recipe.steps.length;
  const step = at > 0 ? recipe.steps[at - 1] : null;
  const who = cook || t('the cook', 'बनाने वाले');

  useEffect(() => {
    if (videoKey) void mediaUrl(videoKey).then(setSrc);
  }, [videoKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setAt((n) => Math.min(total, n + 1));
      if (e.key === 'ArrowLeft') setAt((n) => Math.max(0, n - 1));
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      speechSynthesis?.cancel();
    };
  }, [total, onClose]);

  const questions = [
    ...recipe.ingredients
      .filter((i) => i.vague)
      .map((i) =>
        t(
          `How much ${i.item.toLowerCase()}${i.amount ? ` when you say "${i.amount}"` : ''}?`,
          `${i.item}${i.amount ? ` "${i.amount}"` : ''} मतलब कितना?`,
        ),
      ),
    ...recipe.steps.flatMap((s) =>
      s.askTheCook
        .filter((q) => !recipe.ingredients.some((i) => i.vague && i.amount === q))
        .map((q) => t(`Step ${s.order}: what does "${q}" mean in cups or spoons?`, `स्टेप ${s.order}: "${q}" मतलब कितने कप या चम्मच?`)),
    ),
  ];

  const readAloud = () => {
    if (!step || !('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    const text = [step.instruction, ...step.cues.map((c) => t(`Look for: ${c}`, `ध्यान दें: ${c}`))].join('. ');
    const u = new SpeechSynthesisUtterance(text);
    // Devanagari reads better with a Hindi voice.
    u.lang = /[ऀ-ॿ]/.test(text) ? 'hi-IN' : 'en-IN';
    u.rate = 0.92;
    speechSynthesis.speak(u);
  };

  const watch = () => {
    if (!video.current || step?.startSec == null) return;
    video.current.currentTime = step.startSec;
    void video.current.play();
  };

  return (
    <div role="dialog" aria-modal aria-label={t(`Cooking ${recipe.title}`, `${recipe.title} बना रहे हैं`)} className="fixed inset-0 z-[1300] flex flex-col bg-paper">
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:text-ink" aria-label={t('Close cook mode', 'कुक मोड बंद करें')}>
          <X size={20} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{recipe.title}</p>
          <p className="text-xs text-muted">{at === 0 ? t('Before you start', 'शुरू करने से पहले') : t(`Step ${at} of ${total}`, `स्टेप ${at} / ${total}`)}</p>
        </div>
      </header>

      {/* progress */}
      <div className="flex gap-1 px-4 pt-3" aria-hidden>
        {Array.from({ length: total + 1 }, (_, i) => (
          <button key={i} onClick={() => setAt(i)} className={cx('h-1.5 flex-1 rounded-full', i <= at ? 'bg-ink' : 'bg-line')} />
        ))}
      </div>

      <main className="mx-auto w-full max-w-2xl flex-1 overflow-y-auto px-5 py-6">
        {src && <video ref={video} src={src} controls playsInline className={cx('mb-5 w-full rounded-2xl bg-ink', at === 0 && 'hidden')} />}

        {at === 0 ? (
          <>
            <h2 className="board text-[40px]">{t('What you need', 'क्या चाहिए')}</h2>
            {recipe.servings && <p className="mt-1 text-muted">{t(`Serves ${recipe.servings}`, `${recipe.servings} लोगों के लिए`)}</p>}
            <ul className="mt-5 space-y-1">
              {recipe.ingredients.map((ing, i) => (
                <li key={i}>
                  <button
                    onClick={() => setHave((s) => (s.has(i) ? new Set([...s].filter((x) => x !== i)) : new Set(s).add(i)))}
                    className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-card"
                  >
                    <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-md border', have.has(i) ? 'border-ink bg-ink text-paper' : 'border-fog')}>
                      {have.has(i) && <Check size={15} />}
                    </span>
                    <span className={cx('flex-1 text-lg', have.has(i) && 'text-muted line-through')}>{ing.item}</span>
                    <span className={cx('text-right', ing.vague ? 'font-semibold text-sodium-ink' : 'text-muted')}>
                      {ing.amount ?? t('ask', 'पूछें')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>

            {questions.length > 0 && (
              <section className="mt-8 rounded-2xl border border-sodium/40 bg-sodium/10 p-5">
                <h3 className="text-lg font-semibold">{t(`Questions for ${who}`, `${who} से सवाल`)}</h3>
                <p className="mt-1 text-sm text-muted">
                  {t('The amounts said as "thoda sa" or "andaaz se". Ask before you start.', 'जो मात्रा "थोड़ा सा" या "अंदाज़ से" कही गई। शुरू करने से पहले पूछ लें।')}
                </p>
                <ul className="mt-3 list-disc space-y-1.5 pl-5">
                  {questions.map((q) => (
                    <li key={q}>{q}</li>
                  ))}
                </ul>
                <a
                  className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-card px-4 text-[15px] font-semibold hover:border-fog"
                  href={`https://wa.me/?text=${encodeURIComponent(
                    `${t(`Making ${recipe.title} your way. A few questions:`, `${recipe.title} आपके तरीक़े से बना रहे हैं। कुछ सवाल:`)}\n${questions.map((q) => `- ${q}`).join('\n')}`,
                  )}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <MessageCircle size={16} /> {t(`Send to ${who}`, `${who} को भेजें`)}
                </a>
              </section>
            )}
          </>
        ) : (
          step && (
            <>
              <p className="board text-[64px] text-fog">{step.order}</p>
              <p className="mt-2 text-[26px] leading-snug font-medium sm:text-[30px]">{step.instruction}</p>

              {step.cues.length > 0 && (
                <div className="mt-6 flex gap-3 rounded-2xl bg-ink p-5 text-paper">
                  <Eye size={22} className="mt-0.5 shrink-0 text-sodium" />
                  <div>
                    <p className="text-sm text-paper/70">{t('Look for', 'ध्यान दें')}</p>
                    {step.cues.map((c) => (
                      <p key={c} className="mt-1 text-xl leading-snug">
                        {c}
                      </p>
                    ))}
                  </div>
                </div>
              )}

              {step.askTheCook.length > 0 && (
                <p className="mt-5 flex flex-wrap items-center gap-2 text-[15px]">
                  <span className="text-muted">{t(`Ask ${who} how much:`, `${who} से पूछें कितना:`)}</span>
                  {step.askTheCook.map((q) => (
                    <span key={q} className="rounded-full bg-sodium/15 px-3 py-1 font-semibold text-sodium-ink">
                      “{q}”
                    </span>
                  ))}
                </p>
              )}

              <div className="mt-6 flex flex-wrap gap-2">
                <Button variant="ghost" onClick={readAloud}>
                  <Volume2 size={16} /> {t('Read aloud', 'पढ़कर सुनाएँ')}
                </Button>
                {src && step.startSec != null && (
                  <Button variant="ghost" onClick={watch}>
                    <Play size={16} /> {t('Watch this step', 'यह स्टेप देखें')}
                  </Button>
                )}
              </div>
            </>
          )
        )}
      </main>

      <footer className="flex gap-3 border-t border-line px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
        <Button variant="ghost" className="min-h-12 flex-1" disabled={at === 0} onClick={() => setAt(at - 1)}>
          <ArrowLeft size={18} /> {t('Back', 'पीछे')}
        </Button>
        {at < total ? (
          <Button className="min-h-12 flex-[2]" onClick={() => setAt(at + 1)}>
            {at === 0 ? t('Start cooking', 'बनाना शुरू करें') : t('Next step', 'अगला स्टेप')} <ArrowRight size={18} />
          </Button>
        ) : (
          <Button className="min-h-12 flex-[2]" onClick={onClose}>
            {t('Done', 'हो गया')} <Check size={18} />
          </Button>
        )}
      </footer>
    </div>
  );
}
