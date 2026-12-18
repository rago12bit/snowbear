import { CookingPot, HandHeart, TrainFront, Wind, type LucideIcon } from 'lucide-react';
import { startDemo } from './lib/amplify';
import { Button, Signal, type Tone } from './lib/ui';
import { useT } from './lib/i18n';
import { WinterBackdrop } from './lib/WinterBackdrop';
import { BearMark } from './modules/home/Bears';

type Row = { Icon: LucideIcon; name: [string, string]; who: [string, string]; tone: Tone; verdict: [string, string]; detail: [string, string] };

const ROWS: Row[] = [
  {
    Icon: TrainFront,
    name: ['Fog Watch', 'कोहरा निगरानी'],
    who: ['Two trains home, one change', 'घर तक दो ट्रेनें, एक बदलाव'],
    tone: 'missed',
    verdict: ['Likely to miss 15004', '15004 छूट सकती है'],
    detail: [
      '12560 is 40 min late into Kanpur, with dense fog forecast. Plan B: 12553 at 12:40 PM.',
      '12560 कानपुर 40 मिनट लेट पहुँचेगी, घने कोहरे का अनुमान है। दूसरा विकल्प: 12553, दोपहर 12:40।',
    ],
  },
  {
    Icon: Wind,
    name: ['Clear Air', 'साफ़ हवा'],
    who: ['A captain picking practice time', 'प्रैक्टिस का समय चुनता कप्तान'],
    tone: 'tight',
    verdict: ['Wait till 3 PM', 'दोपहर 3 बजे तक रुकें'],
    detail: [
      'North Campus ground clears to about 58 by mid-afternoon, from 255 this morning.',
      'नॉर्थ कैंपस ग्राउंड पर हवा सुबह के 255 से दोपहर तक लगभग 58 हो जाएगी।',
    ],
  },
  {
    Icon: CookingPot,
    name: ['Kitchen', 'रसोई'],
    who: ["Dadi's halwa, written down", 'दादी का हलवा, लिखा हुआ'],
    tone: 'neutral',
    verdict: ['Add ghee, “thoda sa”', 'घी डालें, “थोड़ा सा”'],
    detail: ['Look for ghee separating at the edges. Ask Dadi how much.', 'देखें कि घी किनारों पर अलग होने लगे। दादी से पूछें कितना।'],
  },
  {
    Icon: HandHeart,
    name: ['Blanket Run', 'कंबल अभियान'],
    who: ['Volunteers and night shelters', 'स्वयंसेवक और रैन बसेरे'],
    tone: 'safe',
    verdict: ['25 blankets to Sarai Kale Khan', '25 कंबल सराय काले खां तक'],
    detail: [
      'Claimed by you, so nobody else drives there with the same load.',
      'आपने ज़िम्मा लिया है, तो कोई और वही सामान लेकर नहीं जाएगा।',
    ],
  },
];

export function Landing({ onSignIn }: { onSignIn: () => void }) {
  const t = useT();
  const pick = ([en, hi]: [string, string]) => t(en, hi);
  return (
    <div className="relative min-h-dvh">
      <WinterBackdrop />
      <header className="relative mx-auto flex max-w-5xl items-center justify-between px-5 py-5 lg:px-8">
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

      <main className="relative mx-auto max-w-5xl px-5 pb-36 lg:px-8">
        <section className="pt-10 pb-12 lg:pt-16">
          <h1 className="board max-w-[14ch] text-[56px] sm:text-[76px] lg:text-[92px]">{t('Winter, one call at a time.', 'सर्दी, एक-एक फ़ैसला।')}</h1>
          <p className="mt-6 max-w-[52ch] text-lg leading-relaxed text-muted">
            {t(
              "Fog that wrecks a train connection, smog that cancels practice, a recipe nobody wrote down, a pile of blankets that hasn't reached a shelter. Snowbear turns each into one clear answer.",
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

        <section aria-label={t('What it tells you', 'यह क्या बताता है')} className="snowcap rounded-3xl border border-white bg-card shadow-[0_20px_50px_-28px_rgb(27_79_163/0.45)]">
          {ROWS.map((r) => (
            <div key={r.name[0]} className="grid gap-x-6 gap-y-2 border-b border-line px-5 py-5 last:border-b-0 sm:grid-cols-[200px_1fr] sm:px-7">
              <div className="flex items-center gap-3 sm:items-start">
                <r.Icon size={20} className="shrink-0 text-muted sm:mt-1" />
                <div>
                  <p className="font-semibold">{pick(r.name)}</p>
                  <p className="text-sm text-muted">{pick(r.who)}</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <span className="mt-2.5">
                  <Signal tone={r.tone} size={11} />
                </span>
                <div>
                  <p className="board text-3xl sm:text-4xl">{pick(r.verdict)}</p>
                  <p className="mt-1.5 max-w-[60ch] text-base text-muted">{pick(r.detail)}</p>
                </div>
              </div>
            </div>
          ))}
        </section>

        <p className="mt-10 max-w-[70ch] text-sm leading-relaxed text-muted">
          {t(
            'Runs on AWS: Amplify, Cognito, AppSync, DynamoDB, Lambda, EventBridge, S3, Amazon Transcribe and Amazon Bedrock with Strands Agents. Weather and air forecasts from Open-Meteo, station readings from OpenAQ.',
            'AWS पर चलता है: Amplify, Cognito, AppSync, DynamoDB, Lambda, EventBridge, S3, Amazon Transcribe और Strands Agents के साथ Amazon Bedrock। मौसम और हवा का पूर्वानुमान Open-Meteo से, स्टेशन रीडिंग OpenAQ से।',
          )}
        </p>
      </main>
    </div>
  );
}
