import { CookingPot, HandHeart, TrainFront, Wind, type LucideIcon } from 'lucide-react';
import { startDemo } from './lib/amplify';
import { Button, Signal, type Tone } from './lib/ui';

const ROWS: { Icon: LucideIcon; name: string; who: string; tone: Tone; verdict: string; detail: string }[] = [
  {
    Icon: TrainFront,
    name: 'Fog Watch',
    who: 'Two trains home, one change',
    tone: 'missed',
    verdict: 'Likely to miss 15004',
    detail: '12560 is 40 min late into Kanpur, with dense fog forecast. Plan B: 12553 at 12:40 PM.',
  },
  {
    Icon: Wind,
    name: 'Clear Air',
    who: 'A captain picking practice time',
    tone: 'tight',
    verdict: 'Wait till 2:30 PM',
    detail: 'North Campus ground clears to about 70 in the afternoon, from 180 this morning.',
  },
  {
    Icon: CookingPot,
    name: 'Kitchen',
    who: "Dadi's halwa, written down",
    tone: 'neutral',
    verdict: 'Add ghee, “thoda sa”',
    detail: 'Look for ghee separating at the edges. Ask Dadi how much.',
  },
  {
    Icon: HandHeart,
    name: 'Blanket Run',
    who: 'Volunteers and night shelters',
    tone: 'safe',
    verdict: '25 blankets to Sarai Kale Khan',
    detail: 'Claimed by you, so nobody else drives there with the same load.',
  },
];

export function Landing({ onSignIn }: { onSignIn: () => void }) {
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 py-5 lg:px-8">
        <span className="board text-2xl">Snowbear</span>
        <button onClick={onSignIn} className="text-[15px] font-medium underline-offset-4 hover:underline">
          Sign in
        </button>
      </header>

      <main className="mx-auto max-w-5xl px-5 pb-16 lg:px-8">
        <section className="pt-10 pb-12 lg:pt-16">
          <h1 className="board max-w-[14ch] text-[56px] sm:text-[76px] lg:text-[92px]">Winter, one call at a time.</h1>
          <p className="mt-6 max-w-[52ch] text-lg leading-relaxed text-muted">
            Fog that wrecks a train connection, smog that cancels practice, a recipe nobody wrote down, a pile of blankets that
            hasn't reached a shelter. Snowbear turns each into one clear answer.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Button onClick={startDemo} className="min-h-12 px-6 text-base">
              Try it with a sample day
            </Button>
            <Button variant="ghost" onClick={onSignIn} className="min-h-12 px-6 text-base">
              Sign in
            </Button>
            <span className="text-sm text-muted">The sample needs no account.</span>
          </div>
        </section>

        <section aria-label="What it tells you" className="overflow-hidden rounded-3xl border border-line bg-card">
          {ROWS.map((r) => (
            <div key={r.name} className="grid gap-x-6 gap-y-2 border-b border-line px-5 py-5 last:border-b-0 sm:grid-cols-[200px_1fr] sm:px-7">
              <div className="flex items-center gap-3 sm:items-start">
                <r.Icon size={20} className="shrink-0 text-muted sm:mt-1" />
                <div>
                  <p className="font-semibold">{r.name}</p>
                  <p className="text-sm text-muted">{r.who}</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <span className="mt-2.5">
                  <Signal tone={r.tone} size={11} />
                </span>
                <div>
                  <p className="board text-[30px] sm:text-[36px]">{r.verdict}</p>
                  <p className="mt-1.5 max-w-[60ch] text-[15px] text-muted">{r.detail}</p>
                </div>
              </div>
            </div>
          ))}
        </section>

        <p className="mt-10 max-w-[70ch] text-sm leading-relaxed text-muted">
          Runs on AWS: Amplify, Cognito, AppSync, DynamoDB, Lambda, EventBridge, S3, Amazon Transcribe and Amazon Bedrock with Strands
          Agents. Weather and air forecasts from Open-Meteo, station readings from OpenAQ.
        </p>
      </main>
    </div>
  );
}
