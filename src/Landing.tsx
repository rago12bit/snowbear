import { useEffect, useState } from 'react';
import { HandHeart, TrainFront, Wind, type LucideIcon } from 'lucide-react';
import { startDemo } from './lib/amplify';
import { Button, Signal } from './lib/ui';
import { useT } from './lib/i18n';
import { WinterBackdrop } from './lib/WinterBackdrop';
import { BearMark } from './modules/home/Bears';
import type { SampleVerdicts } from './lib/samplePreview';

type Key = 'trains' | 'air' | 'blankets';
type Row = { key: Key; Icon: LucideIcon; name: [string, string]; who: [string, string] };

const ROWS: Row[] = [
  { key: 'blankets', Icon: HandHeart, name: ['Blanket Run', 'कंबल अभियान'], who: ['Volunteers and night shelters', 'स्वयंसेवक और रैन बसेरे'] },
  { key: 'air', Icon: Wind, name: ['Clear Air', 'साफ़ हवा'], who: ['A captain picking practice time', 'प्रैक्टिस का समय चुनता कप्तान'] },
  { key: 'trains', Icon: TrainFront, name: ['Fog Watch', 'कोहरा निगरानी'], who: ['Two trains home, one change', 'घर तक दो ट्रेनें, एक बदलाव'] },
];

/** The sample day's verdicts, worked out in the browser once the page is up. */
function useSample() {
  const [sample, setSample] = useState<SampleVerdicts | null>(null);
  useEffect(() => {
    let alive = true;
    import('./lib/samplePreview')
      .then((m) => m.sampleVerdicts())
      .then((v) => alive && setSample(() => v))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return sample;
}

export function Landing({ onSignIn }: { onSignIn: () => void }) {
  const t = useT();
  const pick = ([en, hi]: [string, string]) => t(en, hi);
  const sample = useSample();
  const verdicts = sample?.(t);
  return (
    <div className="relative min-h-dvh">
      <WinterBackdrop />
      <header className="relative mx-auto flex max-w-6xl items-center justify-between px-5 py-5 lg:px-8">
        <span className="flex items-center gap-2">
          <BearMark className="h-9 w-9" />
          <span className="board text-2xl">Snowbear</span>
        </span>
        <div className="flex items-center gap-4">
          <button onClick={onSignIn} className="text-base font-medium underline-offset-4 hover:underline">
            {t('Sign in', 'साइन इन')}
          </button>
        </div>
      </header>

      <main className="relative mx-auto max-w-6xl px-5 pb-36 lg:px-8">
        {/* On a wide screen the sample day's answers sit beside the headline, so the page opens on the product. */}
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:items-center lg:gap-14 lg:pt-14">
        <section className="pt-10 pb-12 lg:py-0">
          <h1 className="board max-w-[14ch] text-[56px] sm:text-[76px] lg:text-[92px]">{t('Winter, one call at a time.', 'सर्दी, एक-एक फ़ैसला।')}</h1>
          <p className="mt-6 max-w-[52ch] text-lg leading-relaxed text-muted">
            {t(
              "Fog that wrecks a train connection, smog that cancels practice, a pile of blankets that hasn't reached a shelter. Snowbear turns each into one clear answer.",
              'कोहरा जो ट्रेन का कनेक्शन बिगाड़ दे, धुंध जो प्रैक्टिस रुकवा दे, एक रेसिपी जो किसी ने लिखी नहीं, कंबलों का ढेर जो रैन बसेरे तक नहीं पहुँचा। Snowbear हर एक का एक साफ़ जवाब देता है।',
            )}
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Button onClick={startDemo} className="min-h-12 px-6 text-base">
              {t('Try it with a sample day', 'नमूना दिन के साथ आज़माएँ')}
            </Button>
            <Button variant="ghost" onClick={onSignIn} className="min-h-12 px-6 text-base">
              {t('Sign in', 'साइन इन')}
            </Button>
            <span className="text-sm text-muted">{t('The sample needs no account.', 'नमूने के लिए खाता नहीं चाहिए।')}</span>
          </div>
        </section>

        <div>
        <p className="mb-3 hidden text-sm text-muted lg:block">{t('The sample day, right now:', 'नमूना दिन, अभी:')}</p>
        <section aria-label={t('What it tells you', 'यह क्या बताता है')} className="snowcap rounded-3xl border border-white bg-card shadow-[0_20px_50px_-28px_rgb(27_79_163/0.45)]">
          {ROWS.map((r) => {
            const v = verdicts?.[r.key];
            return (
              <div key={r.key} className="grid gap-x-6 gap-y-2 border-b border-line px-5 py-5 last:border-b-0 sm:grid-cols-[200px_1fr] sm:px-7 lg:grid-cols-1 lg:gap-y-1.5 lg:px-6">
                <div className="flex items-center gap-3 sm:items-start lg:items-center">
                  <r.Icon size={20} className="shrink-0 text-muted sm:mt-1 lg:mt-0" />
                  <div className="lg:flex lg:items-baseline lg:gap-2">
                    <p className="font-semibold">{pick(r.name)}</p>
                    <p className="text-sm text-muted">{pick(r.who)}</p>
                  </div>
                </div>
                {v ? (
                  <div className="flex items-start gap-3">
                    <span className="mt-2.5">
                      <Signal tone={v.tone} size={11} />
                    </span>
                    <div>
                      <p className="board text-3xl sm:text-4xl lg:text-3xl">{v.title}</p>
                      <p className="mt-1.5 max-w-[60ch] text-base text-muted">{v.sub}</p>
                    </div>
                  </div>
                ) : (
                  <div aria-hidden className="flex items-start gap-3 pt-1">
                    <span className="mt-2 h-[11px] w-[11px] rounded-full bg-line" />
                    <div className="flex-1">
                      <div className="h-8 w-2/3 max-w-xs rounded-lg bg-line/70" />
                      <div className="mt-2.5 h-4 w-11/12 max-w-md rounded bg-line/50" />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </section>
        </div>
        </div>

        <p className="mt-10 max-w-[70ch] text-sm leading-relaxed text-muted">
          {t(
            'Runs on AWS: Amplify, Cognito, AppSync, DynamoDB, Lambda and EventBridge. Night shelters from the Delhi Urban Shelter Improvement Board. Weather and air forecasts from Open-Meteo, station readings from OpenAQ.',
            'AWS पर चलता है: Amplify, Cognito, AppSync, DynamoDB, Lambda और EventBridge। रैन बसेरे दिल्ली शहरी आश्रय सुधार बोर्ड से। मौसम और हवा का पूर्वानुमान Open-Meteo से, स्टेशन रीडिंग OpenAQ से।',
          )}
        </p>
      </main>
    </div>
  );
}
