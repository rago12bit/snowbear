import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowRight, CloudCog, Database, HandHeart, LogIn, TrainFront, Wind, type LucideIcon } from 'lucide-react';
import { startDemo } from './lib/amplify';
import { cx } from './lib/ui';
import { useT } from './lib/i18n';
import { WinterBackdrop } from './lib/WinterBackdrop';
import { BearMark, SittingBear } from './modules/home/Bears';
import { PolarScene } from './modules/home/PolarScene';

type Pair = [string, string];
interface Part {
  Icon: LucideIcon;
  name: Pair;
  who: Pair;
  does: Pair[];
}

const PARTS: Part[] = [
  {
    Icon: HandHeart,
    name: ['Blanket Run', 'कंबल अभियान'],
    who: ["For volunteers and Delhi's night shelters", 'स्वयंसेवकों और दिल्ली के रैन बसेरों के लिए'],
    does: [
      ["Which of DUSIB's 300-plus night shelters are short of warm clothes tonight, and how cold it will get there.", 'DUSIB के 300 से ज़्यादा रैन बसेरों में से किसे आज रात गर्म कपड़े चाहिए, और वहाँ कितनी ठंड होगी।'],
      ["Drop clothes at a collection point, or carry a load to a shelter. A claim holds it, so two volunteers don't take the same one.", 'कपड़े कलेक्शन पॉइंट पर दें, या एक खेप रैन बसेरे तक ले जाएँ। क्लेम उसे रोकता है, ताकि दो स्वयंसेवक एक ही न उठाएँ।'],
      ['A bed with space tonight for someone out in the cold, for women, families or children.', 'ठंड में बाहर किसी के लिए आज रात खाली बिस्तर, महिलाओं, परिवारों या बच्चों के लिए।'],
      ['The shelter rescue line, 14461, one tap away.', 'रैन बसेरा रेस्क्यू लाइन, 14461, एक टैप पर।'],
    ],
  },
  {
    Icon: Wind,
    name: ['Clear Air', 'साफ़ हवा'],
    who: ['For coaches, captains and parents', 'कोच, कप्तानों और माता-पिता के लिए'],
    does: [
      ['The cleanest hours to play at your own grounds, checked against the nearest live air monitors.', 'आपके अपने ग्राउंड पर खेलने के सबसे साफ़ घंटे, पास के चालू एयर मॉनिटरों से मिलाकर।'],
      ['What the air allows for kids, adults or someone with asthma: a full game, more breaks, light play or indoors.', 'बच्चों, बड़ों या अस्थमा वालों के लिए हवा क्या इजाज़त देती है: पूरा खेल, ज़्यादा आराम, हल्का खेल या अंदर।'],
      ["The days ahead, and each monitor's last week.", 'आने वाले दिन, और हर मॉनिटर का पिछला हफ़्ता।'],
      ["A note at 7 AM with today's best hour, and at 6 PM with tomorrow's.", 'सुबह 7 बजे आज का सबसे अच्छा घंटा, शाम 6 बजे कल का।'],
    ],
  },
  {
    Icon: TrainFront,
    name: ['Fog Watch', 'कोहरा निगरानी'],
    who: ['For anyone changing trains in the fog', 'कोहरे में ट्रेन बदलने वाले हर किसी के लिए'],
    does: [
      ["Your chance of making the connection, from the first train's delay and the fog along the route.", 'कनेक्शन पकड़ने की संभावना, पहली ट्रेन की देरी और रास्ते के कोहरे से।'],
      ['Plan B: the later trains you could take instead, each with its own chance.', 'प्लान B: बाद की ट्रेनें जो आप ले सकते हैं, हर एक की अपनी संभावना के साथ।'],
      ['Delays reported by riders on the same train.', 'उसी ट्रेन के यात्रियों की बताई देरी।'],
      ['When the full-fare refund applies, and when to leave to pick someone up.', 'पूरा किराया कब वापस मिलता है, और किसी को लेने कब निकलें।'],
    ],
  },
];

const AWS: [string, Pair][] = [
  ['AWS Amplify', ['Builds and hosts the app and its backend', 'ऐप और उसका बैकएंड बनाता और होस्ट करता है']],
  ['Amazon Cognito', ['Accounts and sign-in', 'खाते और साइन इन']],
  ['AWS AppSync and Amazon DynamoDB', ['Your trips, grounds and pickups, updated live', 'आपकी यात्राएँ, ग्राउंड और पिकअप, लाइव अपडेट']],
  ['AWS Lambda', ['Five background jobs: fog, air, shelters, pickups and the air report', 'पाँच बैकग्राउंड काम: कोहरा, हवा, रैन बसेरे, पिकअप और हवा की रिपोर्ट']],
  ['Amazon EventBridge Scheduler', ['Runs those jobs on time, the air report on Delhi time', 'इन कामों को समय पर चलाता है, हवा की रिपोर्ट दिल्ली के समय पर']],
  ['Amazon Location Service', ['Maps, road times and shelter addresses', 'मैप, सड़क का समय और रैन बसेरों के पते']],
  ['Amazon Polly', ['Reads your day out loud', 'आपका दिन पढ़कर सुनाता है']],
  ['Amazon CloudWatch', ['Alarms and a dashboard for every job', 'हर काम के लिए अलार्म और डैशबोर्ड']],
  ['Chronos-Bolt on Lambda', ["Forecasts each air monitor's next day", 'हर एयर मॉनिटर का अगला दिन बताता है']],
];

const DATA: [string, Pair][] = [
  ['Delhi Urban Shelter Improvement Board', ["Every night shelter and last night's count", 'हर रैन बसेरा और पिछली रात की गिनती']],
  ['OpenAQ', ['Readings from government air monitors', 'सरकारी एयर मॉनिटरों की रीडिंग']],
  ['Open-Meteo', ['Air (CAMS), fog and temperature forecasts', 'हवा (CAMS), कोहरे और तापमान का पूर्वानुमान']],
  ['Riders', ['Delays reported from the train itself', 'ट्रेन से ही बताई गई देरी']],
];

/** Adds `in` once the element scrolls into view, for a single rise. */
function Rise({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          el.classList.add('in');
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px -10% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref} className={cx('scroll-rise', className)} style={{ transitionDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}

function SignInButton({ onSignIn, big = false }: { onSignIn: () => void; big?: boolean }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onSignIn}
      className={cx(
        'btn-ice inline-flex items-center justify-center gap-2 rounded-full font-semibold text-white shadow-[0_10px_28px_-12px_rgb(27_79_163/0.7)]',
        big ? 'min-h-13 px-7 text-lg' : 'min-h-10 px-5 text-base',
      )}
    >
      <LogIn size={big ? 19 : 17} aria-hidden /> {t('Sign in', 'साइन इन')}
    </button>
  );
}

function SampleButton({ dark = false }: { dark?: boolean }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={startDemo}
      className={cx(
        'inline-flex min-h-13 items-center gap-2 rounded-full px-6 text-base font-semibold',
        dark ? 'border border-white/30 text-white hover:bg-white/10' : 'border border-white bg-white/80 text-ink backdrop-blur hover:border-ice/50',
      )}
    >
      {t('Try a sample day', 'नमूना दिन देखें')} <ArrowRight size={17} aria-hidden />
    </button>
  );
}

export function Landing({ onSignIn }: { onSignIn: () => void }) {
  const t = useT();
  const pick = ([en, hi]: Pair) => t(en, hi);
  return (
    <div className="relative min-h-dvh overflow-x-clip">
      <WinterBackdrop hills={false} />
      <header className="relative z-10 mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-5 lg:px-8">
        <span className="flex items-center gap-2">
          <BearMark className="h-9 w-9" />
          <span className="board text-2xl">Snowbear</span>
        </span>
        <div className="flex items-center gap-2 sm:gap-4">
          <button type="button" onClick={startDemo} className="hidden min-h-10 px-2 text-base font-medium text-ink underline-offset-4 hover:underline sm:inline">
            {t('Try a sample day', 'नमूना दिन देखें')}
          </button>
          <SignInButton onSignIn={onSignIn} />
        </div>
      </header>

      {/* The first screen: the headline, then the polar ground the app's home stands on. */}
      <section className="relative flex min-h-[calc(100dvh-80px)] flex-col">
        <div className="polar-rise relative z-10 mx-auto w-full max-w-6xl px-5 pt-8 lg:px-8 lg:pt-14">
          <h1 className="board max-w-[14ch] text-[54px] sm:text-[76px] lg:text-[96px]">{t('Winter, one call at a time.', 'सर्दी, एक-एक फ़ैसला।')}</h1>
          <p className="mt-6 max-w-[52ch] text-lg leading-relaxed text-muted">
            {t(
              "Fog that wrecks a train connection, smog that cancels practice, a pile of blankets that hasn't reached a shelter. Snowbear turns each into one clear answer.",
              'कोहरा जो ट्रेन का कनेक्शन बिगाड़ दे, धुंध जो प्रैक्टिस रुकवा दे, कंबलों का ढेर जो रैन बसेरे तक नहीं पहुँचा। Snowbear हर एक का एक साफ़ जवाब देता है।',
            )}
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <SignInButton onSignIn={onSignIn} big />
            <SampleButton />
          </div>
          <p className="mt-3 text-sm text-muted">{t('New here? You can create an account from Sign in. The sample day needs none.', 'नए हैं? साइन इन से खाता बना सकते हैं। नमूना दिन के लिए खाता नहीं चाहिए।')}</p>
        </div>
        <div className="relative mt-4 min-h-[200px] flex-1 sm:min-h-[260px] lg:min-h-[300px]">
          <PolarScene friends className="absolute inset-x-0 bottom-0 h-[210px] w-full sm:h-[290px] lg:h-[340px]" />
        </div>
      </section>

      {/* What it covers, as you scroll. */}
      <section className="relative bg-[#eef6fd] pb-20 pt-14 lg:pt-20" aria-labelledby="scope">
        <div className="mx-auto max-w-6xl px-5 lg:px-8">
          <Rise>
            <h2 id="scope" className="board text-[40px] sm:text-[56px]">
              {t('Three winter problems, one app', 'सर्दी की तीन मुश्किलें, एक ऐप')}
            </h2>
            <p className="mt-3 max-w-[60ch] text-lg text-muted">
              {t('Built for Delhi in December, when the cold, the smog and the fog all arrive at once.', 'दिसंबर की दिल्ली के लिए बना, जब ठंड, धुंध और कोहरा एक साथ आते हैं।')}
            </p>
          </Rise>

          <div className="mt-24 grid gap-6 lg:grid-cols-3">
            {PARTS.map((p, i) => (
              <Rise key={p.name[0]} delay={i * 120} className="relative">
                {i === 0 && (
                  <svg viewBox="0 0 120 130" className="bear-poke bear-friend on absolute -top-[84px] right-6 z-10 h-[96px] w-[88px]" aria-hidden>
                    <SittingBear wave />
                  </svg>
                )}
                <article className="h-full rounded-[28px] border border-white bg-white/90 p-6 shadow-[0_20px_50px_-30px_rgb(27_79_163/0.45)] sm:p-7">
                  <p className="flex items-center gap-2.5">
                    <span className="grid size-10 place-items-center rounded-full bg-frost text-ice-deep">
                      <p.Icon size={20} aria-hidden />
                    </span>
                    <span className="board text-[30px]">{pick(p.name)}</span>
                  </p>
                  <p className="mt-2 font-medium text-ice-deep">{pick(p.who)}</p>
                  <ul className="mt-4 space-y-3">
                    {p.does.map((d) => (
                      <li key={d[0]} className="flex gap-2.5 text-[15px] leading-snug text-ink">
                        <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-ice" aria-hidden />
                        {pick(d)}
                      </li>
                    ))}
                  </ul>
                </article>
              </Rise>
            ))}
          </div>

          <div className="mt-16 grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <Rise>
              <section className="h-full rounded-[28px] border border-white bg-white/90 p-6 sm:p-7" aria-labelledby="aws">
                <h3 id="aws" className="flex items-center gap-2.5 text-xl font-semibold">
                  <CloudCog size={20} className="text-ice-deep" aria-hidden /> {t('What runs behind it', 'इसके पीछे क्या चलता है')}
                </h3>
                <dl className="mt-4 divide-y divide-line">
                  {AWS.map(([name, what]) => (
                    <div key={name} className="grid gap-x-4 py-2.5 sm:grid-cols-[15rem_1fr]">
                      <dt className="font-semibold">{name}</dt>
                      <dd className="text-muted">{pick(what)}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            </Rise>
            <Rise delay={120}>
              <section className="h-full rounded-[28px] border border-white bg-white/90 p-6 sm:p-7" aria-labelledby="data">
                <h3 id="data" className="flex items-center gap-2.5 text-xl font-semibold">
                  <Database size={19} className="text-ice-deep" aria-hidden /> {t('Where the answers come from', 'जवाब कहाँ से आते हैं')}
                </h3>
                <dl className="mt-4 divide-y divide-line">
                  {DATA.map(([name, what]) => (
                    <div key={name} className="py-2.5">
                      <dt className="font-semibold">{name}</dt>
                      <dd className="text-muted">{pick(what)}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            </Rise>
          </div>

          <Rise className="mt-16">
            <section className="rounded-[32px] bg-ink px-6 py-10 text-paper sm:px-10 sm:py-12" aria-labelledby="start">
              <h2 id="start" className="board text-[36px] text-white sm:text-[48px]">
                {t('Keep your trains, grounds and pickups', 'अपनी ट्रेनें, ग्राउंड और पिकअप सँभालें')}
              </h2>
              <p className="mt-2 max-w-[56ch] text-lg text-white/80">
                {t('Sign in and Snowbear watches them for you, and tells you when something changes, even with the app closed.', 'साइन इन करें, Snowbear उन पर नज़र रखता है और कुछ बदले तो बताता है, ऐप बंद हो तब भी।')}
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <SignInButton onSignIn={onSignIn} big />
                <SampleButton dark />
              </div>
            </section>
          </Rise>
        </div>
      </section>
    </div>
  );
}
