import { Suspense, lazy, useEffect, useState } from 'react';
import { I18n } from 'aws-amplify/utils';
import { signOut } from 'aws-amplify/auth';
import { useAuthState } from './lib/auth';
import { clearSaved } from './lib/live';
import { ArrowLeft, HandHeart, LogOut, Map as MapIcon, Snowflake, TrainFront, Wind, type LucideIcon } from 'lucide-react';
import { demoMode, hasBackend, leaveDemo, localMode } from './lib/amplify';
import { Landing } from './Landing';
import { cx } from './lib/ui';
import { LangProvider, SIGN_IN_HINDI, useLang, useT } from './lib/i18n';
import { WinterBackdrop } from './lib/WinterBackdrop';
import { BearMark } from './modules/home/Bears';
import type { TabId } from './lib/nav';

// Each screen loads when first opened, so the first visit downloads only what it shows.
const HomePage = lazy(() => import('./modules/home/HomePage').then((m) => ({ default: m.HomePage })));
const TodayPage = lazy(() => import('./modules/today/TodayPage').then((m) => ({ default: m.TodayPage })));
const FogPage = lazy(() => import('./modules/fog/FogPage').then((m) => ({ default: m.FogPage })));
const AirPage = lazy(() => import('./modules/air/AirPage').then((m) => ({ default: m.AirPage })));
const ReliefPage = lazy(() => import('./modules/relief/ReliefPage').then((m) => ({ default: m.ReliefPage })));

const TABS = [
  { id: 'home', short: 'Home', hi: 'होम', Icon: Snowflake, Page: HomePage },
  { id: 'today', short: 'Today', hi: 'आज', Icon: MapIcon, Page: TodayPage },
  { id: 'fog', short: 'Trains', hi: 'ट्रेन', Icon: TrainFront, Page: FogPage },
  { id: 'air', short: 'Air', hi: 'हवा', Icon: Wind, Page: AirPage },
  { id: 'relief', short: 'Blankets', hi: 'कंबल', Icon: HandHeart, Page: ReliefPage },
] as const satisfies readonly { id: TabId; short: string; hi: string; Icon: LucideIcon; Page: unknown }[];

I18n.putVocabulariesForLanguage('hi', SIGN_IN_HINDI);

export default function App() {
  return (
    <LangProvider>
      <Root />
    </LangProvider>
  );
}

function Root() {
  const { lang } = useLang();
  useEffect(() => I18n.setLanguage(lang), [lang]);
  const t = useT();
  // ?landing shows the front page even when signed in (handy for previews).
  if (new URLSearchParams(location.search).has('landing')) return <Landing onSignIn={() => location.assign(location.pathname)} />;
  if (localMode) return <Shell account={demoMode ? t('Sample day', 'नमूना दिन') : t('Local preview', 'लोकल प्रीव्यू')} />;
  return <Gate />;
}

const SignIn = lazy(() => import('./SignIn'));

/** Signed out: the landing page, or the sign-in form once asked for. */
function Gate() {
  const auth = useAuthState();
  const [signingIn, setSigningIn] = useState(false);
  const t = useT();
  if (auth.status === 'configuring') return null;
  if (auth.status === 'signedIn')
    return (
      <Shell
        account={auth.account}
        onSignOut={() => {
          setSigningIn(false);
          // What this account's lists left on the phone goes with it.
          clearSaved();
          void signOut();
        }}
      />
    );
  if (!signingIn) return <Landing onSignIn={() => setSigningIn(true)} />;
  return (
    <div className="relative py-10">
      <WinterBackdrop />
      <div className="relative mx-auto mb-6 flex w-fit items-center gap-4">
        <button onClick={() => setSigningIn(false)} className="flex items-center gap-2 text-sm text-muted hover:text-ink">
          <ArrowLeft size={16} /> {t('Back', 'वापस')}
        </button>
      </div>
      {/* Above the snowy backdrop, which is fixed behind everything. */}
      <div className="relative z-10">
        <Suspense fallback={<ScreenLoading />}>
          <SignIn />
        </Suspense>
      </div>
    </div>
  );
}

function Shell({ account, onSignOut }: { account?: string; onSignOut?: () => void }) {
  // A notification opens the app on its tab (?tab=fog), or, if already open, asks it to switch.
  const [tab, setTab] = useState<TabId>(() => {
    const asked = new URLSearchParams(location.search).get('tab');
    return TABS.some((x) => x.id === asked) ? (asked as TabId) : 'home';
  });
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'open-tab' && TABS.some((x) => x.id === e.data.tab)) setTab(e.data.tab);
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, []);
  const { Page } = TABS.find((x) => x.id === tab)!;
  const t = useT();

  return (
    <div className="relative flex min-h-dvh flex-col lg:flex-row">
      <WinterBackdrop />

      {/* Desktop: a frosted rail on the left */}
      <nav
        aria-label={t('Sections', 'विभाग')}
        className="glass sticky top-0 z-20 hidden h-dvh w-[96px] shrink-0 flex-col items-center border-r border-white/70 py-5 shadow-[6px_0_30px_-20px_rgb(27_79_163/0.5)] lg:flex"
      >
        <button onClick={() => setTab('home')} className="group mb-6 flex flex-col items-center gap-1" aria-label={t('Snowbear home', 'स्नोबेयर होम')}>
          <BearMark className="h-10 w-10 transition-transform duration-300 group-hover:-translate-y-0.5" />
          <span className="board text-lg text-ink">Snowbear</span>
        </button>
        <div className="flex flex-col gap-1.5">
          {TABS.map((x) => (
            <RailButton key={x.id} active={tab === x.id} onClick={() => setTab(x.id)} Icon={x.Icon} label={t(x.short, x.hi)} />
          ))}
        </div>
        <div className="mt-auto flex w-full flex-col items-center gap-2 px-2 text-center">
          <span className="max-w-full truncate text-xs text-muted" title={account}>
            {account}
          </span>
          {onSignOut && (
            <button onClick={onSignOut} className="rounded-lg p-2 text-muted hover:bg-frost hover:text-ink" aria-label={t('Sign out', 'साइन आउट')}>
              <LogOut size={18} />
            </button>
          )}
        </div>
      </nav>

      {/* Phone: compact header */}
      <header className="glass sticky top-0 z-[1100] flex h-12 shrink-0 items-center justify-between border-b border-white/70 px-4 lg:hidden">
        <button onClick={() => setTab('home')} className="flex items-center gap-1.5">
          <BearMark className="h-7 w-7" />
          <span className="board text-xl text-ink">Snowbear</span>
        </button>
        {localMode && (
          <div className="flex items-center gap-2 text-sm">
            <span className="rounded-full bg-ink px-2.5 py-1 text-xs font-semibold text-paper" title={demoMode ? t('Nothing you do here is saved.', 'यहाँ कुछ सेव नहीं होता।') : undefined}>
              {demoMode ? t('Sample day', 'नमूना दिन') : t('Local preview', 'लोकल प्रीव्यू')}
            </span>
            {demoMode && hasBackend && (
              <button onClick={leaveDemo} className="min-h-9 rounded-full px-2 font-semibold text-ice-deep underline-offset-2 hover:underline">
                {t('Sign in', 'साइन इन')}
              </button>
            )}
          </div>
        )}
        {onSignOut && (
          <button onClick={onSignOut} className="text-muted" aria-label={t('Sign out', 'साइन आउट')}>
            <LogOut size={18} />
          </button>
        )}
      </header>

      <div className="relative z-10 flex min-w-0 flex-1 flex-col lg:h-dvh">
        {localMode && (
          // Phones carry this in the header instead, to leave the map its room.
          <div className="hidden flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-ink px-4 py-2 text-center text-sm text-paper lg:flex">
            {demoMode
              ? t(
                  'Sample day: a foggy, smoggy December morning in Delhi. Try anything; nothing is saved.',
                  'नमूना दिन: दिल्ली में दिसंबर की कोहरे और धुंध वाली सुबह। कुछ भी आज़माइए, कुछ सेव नहीं होगा।',
                )
              : t('Local preview with sample data. Nothing is sent to AWS.', 'नमूना डेटा के साथ लोकल प्रीव्यू। AWS पर कुछ नहीं भेजा जाता।')}
            {demoMode && hasBackend && (
              <button onClick={leaveDemo} className="font-semibold underline underline-offset-2">
                {t('Sign in to use your own', 'अपने डेटा के लिए साइन इन करें')}
              </button>
            )}
          </div>
        )}
        <main className="flex min-h-0 flex-1 flex-col pb-[calc(64px+env(safe-area-inset-bottom))] lg:overflow-y-auto lg:pb-0">
          <div key={tab} className="page-in flex min-h-0 flex-1 flex-col">
            <Suspense fallback={<ScreenLoading />}>
              <Page goTo={setTab} />
            </Suspense>
          </div>
        </main>
      </div>

      {/* Phone: bottom tab bar */}
      <nav
        aria-label={t('Sections', 'विभाग')}
        style={{ gridTemplateColumns: `repeat(${TABS.length}, minmax(0, 1fr))` }}
        className="glass fixed inset-x-0 bottom-0 z-[1100] grid border-t border-white/70 pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {TABS.map((x) => (
          <button
            key={x.id}
            onClick={() => setTab(x.id)}
            aria-current={tab === x.id ? 'page' : undefined}
            className={cx('flex h-16 flex-col items-center justify-center gap-1 text-xs', tab === x.id ? 'font-semibold text-ice-deep' : 'text-muted')}
          >
            <span className={cx('rounded-full px-3.5 py-1 transition-colors duration-200', tab === x.id && 'btn-ice text-white')}>
              <x.Icon size={20} strokeWidth={tab === x.id ? 2.2 : 1.8} />
            </span>
            {t(x.short, x.hi)}
          </button>
        ))}
      </nav>
    </div>
  );
}

function RailButton({ active, onClick, Icon, label }: { active: boolean; onClick: () => void; Icon: LucideIcon; label: string }) {
  return (
    <button
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cx('group flex w-[80px] flex-col items-center gap-1 rounded-xl py-1.5 text-xs', active ? 'font-semibold text-ice-deep' : 'text-muted hover:text-ink')}
    >
      <span className={cx('rounded-full px-4 py-1.5 transition-colors duration-200', active ? 'btn-ice text-white' : 'group-hover:bg-white')}>
        <Icon size={20} strokeWidth={active ? 2.2 : 1.8} />
      </span>
      {label}
    </button>
  );
}

/** While a screen's code arrives: the snowy backdrop stays, with a quiet note. */
function ScreenLoading() {
  const t = useT();
  return (
    <p className="m-auto animate-pulse text-sm text-muted" aria-live="polite">
      {t('Loading…', 'लोड हो रहा है…')}
    </p>
  );
}
