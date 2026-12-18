import { useEffect, useState } from 'react';
import { I18n } from 'aws-amplify/utils';
import { Authenticator, useAuthenticator } from '@aws-amplify/ui-react';
import { ArrowLeft, CookingPot, HandHeart, LogOut, Map as MapIcon, Snowflake, TrainFront, Wind, type LucideIcon } from 'lucide-react';
import { demoMode, hasBackend, leaveDemo, localMode } from './lib/amplify';
import { Landing } from './Landing';
import { cx } from './lib/ui';
import { LangProvider, LangSwitch, SIGN_IN_HINDI, useLang, useT } from './lib/i18n';
import type { TabId } from './lib/nav';
import { HomePage } from './modules/home/HomePage';
import { TodayPage } from './modules/today/TodayPage';
import { FogPage } from './modules/fog/FogPage';
import { AirPage } from './modules/air/AirPage';
import { KitchenPage } from './modules/kitchen/KitchenPage';
import { ReliefPage } from './modules/relief/ReliefPage';

const TABS = [
  { id: 'home', short: 'Home', hi: 'होम', Icon: Snowflake, Page: HomePage },
  { id: 'today', short: 'Today', hi: 'आज', Icon: MapIcon, Page: TodayPage },
  { id: 'fog', short: 'Trains', hi: 'ट्रेन', Icon: TrainFront, Page: FogPage },
  { id: 'air', short: 'Air', hi: 'हवा', Icon: Wind, Page: AirPage },
  { id: 'kitchen', short: 'Kitchen', hi: 'रसोई', Icon: CookingPot, Page: KitchenPage },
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
  return (
    <Authenticator.Provider>
      <Gate />
    </Authenticator.Provider>
  );
}

/** Signed out: the landing page, or the sign-in form once asked for. */
function Gate() {
  const { authStatus } = useAuthenticator((c) => [c.authStatus]);
  const [signingIn, setSigningIn] = useState(false);
  const t = useT();
  if (authStatus === 'configuring') return null;
  if (authStatus !== 'authenticated' && !signingIn) return <Landing onSignIn={() => setSigningIn(true)} />;
  return (
    <div className={authStatus === 'authenticated' ? undefined : 'py-10'}>
      {authStatus !== 'authenticated' && (
        <div className="mx-auto mb-6 flex w-fit items-center gap-4">
          <button onClick={() => setSigningIn(false)} className="flex items-center gap-2 text-sm text-muted hover:text-ink">
            <ArrowLeft size={16} /> {t('Back', 'वापस')}
          </button>
          <LangSwitch />
        </div>
      )}
      <Authenticator>{({ signOut, user }) => <Shell account={user?.signInDetails?.loginId} onSignOut={signOut} />}</Authenticator>
    </div>
  );
}

function Shell({ account, onSignOut }: { account?: string; onSignOut?: () => void }) {
  const [tab, setTab] = useState<TabId>('home');
  const { Page } = TABS.find((x) => x.id === tab)!;
  const t = useT();

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      {/* Desktop: slim rail on the left */}
      <nav aria-label={t('Sections', 'विभाग')} className="sticky top-0 hidden h-dvh w-[88px] shrink-0 flex-col items-center border-r border-line bg-paper py-5 lg:flex">
        <button onClick={() => setTab('home')} className="board mb-6 text-lg transition-opacity hover:opacity-70">
          Snowbear
        </button>
        <div className="flex flex-col gap-1">
          {TABS.map((x) => (
            <RailButton key={x.id} active={tab === x.id} onClick={() => setTab(x.id)} Icon={x.Icon} label={t(x.short, x.hi)} />
          ))}
        </div>
        <div className="mt-auto flex w-full flex-col items-center gap-2 px-2 text-center">
          <LangSwitch className="mb-2" />
          <span className="max-w-full truncate text-xs text-muted" title={account}>
            {account}
          </span>
          {onSignOut && (
            <button onClick={onSignOut} className="rounded-lg p-2 text-muted hover:bg-card hover:text-ink" aria-label={t('Sign out', 'साइन आउट')}>
              <LogOut size={18} />
            </button>
          )}
        </div>
      </nav>

      {/* Phone: compact header */}
      <header className="sticky top-0 z-[1100] flex h-12 shrink-0 items-center justify-between border-b border-line bg-paper/95 px-4 backdrop-blur lg:hidden">
        <button onClick={() => setTab('home')} className="board text-xl">
          Snowbear
        </button>
        <div className="flex items-center gap-3">
          <LangSwitch />
          {onSignOut && (
            <button onClick={onSignOut} className="text-muted" aria-label={t('Sign out', 'साइन आउट')}>
              <LogOut size={18} />
            </button>
          )}
        </div>
      </header>

      <div className="flex min-w-0 flex-1 flex-col lg:h-dvh">
        {localMode && (
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-ink px-4 py-2 text-center text-sm text-paper">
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
            <Page goTo={setTab} />
          </div>
        </main>
      </div>

      {/* Phone: bottom tab bar */}
      <nav
        aria-label={t('Sections', 'विभाग')}
        className="fixed inset-x-0 bottom-0 z-[1100] grid grid-cols-6 border-t border-line bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
      >
        {TABS.map((x) => (
          <button
            key={x.id}
            onClick={() => setTab(x.id)}
            aria-current={tab === x.id ? 'page' : undefined}
            className={cx('flex h-16 flex-col items-center justify-center gap-1 text-xs', tab === x.id ? 'text-ink' : 'text-muted')}
          >
            <span className={cx('rounded-full px-4 py-1 transition-colors', tab === x.id && 'bg-ink text-paper')}>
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
      className={cx('flex w-[72px] flex-col items-center gap-1 rounded-xl py-2 text-xs', active ? 'text-ink' : 'text-muted hover:text-ink')}
    >
      <span className={cx('rounded-full px-4 py-1.5 transition-colors', active ? 'bg-ink text-paper' : 'hover:bg-card')}>
        <Icon size={20} strokeWidth={active ? 2.2 : 1.8} />
      </span>
      {label}
    </button>
  );
}
