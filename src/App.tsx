import { useState } from 'react';
import { Authenticator, useAuthenticator } from '@aws-amplify/ui-react';
import { ArrowLeft, CookingPot, HandHeart, LogOut, Map as MapIcon, TrainFront, Wind, type LucideIcon } from 'lucide-react';
import { demoMode, hasBackend, leaveDemo, localMode } from './lib/amplify';
import { Landing } from './Landing';
import { cx } from './lib/ui';
import type { TabId } from './lib/nav';
import { TodayPage } from './modules/today/TodayPage';
import { FogPage } from './modules/fog/FogPage';
import { AirPage } from './modules/air/AirPage';
import { KitchenPage } from './modules/kitchen/KitchenPage';
import { ReliefPage } from './modules/relief/ReliefPage';

const TABS = [
  { id: 'today', label: 'Today', short: 'Today', Icon: MapIcon, Page: TodayPage },
  { id: 'fog', label: 'Fog Watch', short: 'Trains', Icon: TrainFront, Page: FogPage },
  { id: 'air', label: 'Clear Air', short: 'Air', Icon: Wind, Page: AirPage },
  { id: 'kitchen', label: 'Kitchen', short: 'Kitchen', Icon: CookingPot, Page: KitchenPage },
  { id: 'relief', label: 'Blanket Run', short: 'Blankets', Icon: HandHeart, Page: ReliefPage },
] as const satisfies readonly { id: TabId; label: string; short: string; Icon: LucideIcon; Page: unknown }[];

export default function App() {
  // ?landing shows the front page even when signed in (handy for previews).
  if (new URLSearchParams(location.search).has('landing')) return <Landing onSignIn={() => location.assign(location.pathname)} />;
  if (localMode) return <Shell account={demoMode ? 'Sample day' : 'Local preview'} />;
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
  if (authStatus === 'configuring') return null;
  if (authStatus !== 'authenticated' && !signingIn) return <Landing onSignIn={() => setSigningIn(true)} />;
  return (
    <div className={authStatus === 'authenticated' ? undefined : 'py-10'}>
      {authStatus !== 'authenticated' && (
        <button onClick={() => setSigningIn(false)} className="mx-auto mb-6 flex items-center gap-2 text-sm text-muted hover:text-ink">
          <ArrowLeft size={16} /> Back
        </button>
      )}
      <Authenticator>{({ signOut, user }) => <Shell account={user?.signInDetails?.loginId} onSignOut={signOut} />}</Authenticator>
    </div>
  );
}

function Shell({ account, onSignOut }: { account?: string; onSignOut?: () => void }) {
  const [tab, setTab] = useState<TabId>('today');
  const { Page } = TABS.find((t) => t.id === tab)!;

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      {/* Desktop: slim rail on the left */}
      <nav aria-label="Sections" className="sticky top-0 hidden h-dvh w-[88px] shrink-0 flex-col items-center border-r border-line bg-paper py-5 lg:flex">
        <span className="board mb-6 text-lg">Snowbear</span>
        <div className="flex flex-col gap-1">
          {TABS.map((t) => (
            <RailButton key={t.id} active={tab === t.id} onClick={() => setTab(t.id)} Icon={t.Icon} label={t.short} />
          ))}
        </div>
        <div className="mt-auto flex w-full flex-col items-center gap-2 px-2 text-center">
          <span className="max-w-full truncate text-[11px] text-muted" title={account}>
            {account}
          </span>
          {onSignOut && (
            <button onClick={onSignOut} className="rounded-lg p-2 text-muted hover:bg-card hover:text-ink" aria-label="Sign out">
              <LogOut size={18} />
            </button>
          )}
        </div>
      </nav>

      {/* Phone: compact header */}
      <header className="sticky top-0 z-[1100] flex h-12 shrink-0 items-center justify-between border-b border-line bg-paper/95 px-4 backdrop-blur lg:hidden">
        <span className="board text-xl">Snowbear</span>
        {onSignOut && (
          <button onClick={onSignOut} className="flex items-center gap-1.5 text-sm text-muted" aria-label="Sign out">
            <LogOut size={16} /> Sign out
          </button>
        )}
      </header>

      <div className="flex min-w-0 flex-1 flex-col lg:h-dvh">
        {localMode && (
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-ink px-4 py-2 text-center text-[13px] text-paper">
            {demoMode
              ? 'Sample day: a foggy, smoggy December morning in Delhi. Try anything; nothing is saved.'
              : 'Local preview with sample data. Nothing is sent to AWS.'}
            {demoMode && hasBackend && (
              <button onClick={leaveDemo} className="font-semibold underline underline-offset-2">
                Sign in to use your own
              </button>
            )}
          </div>
        )}
        <main className="flex min-h-0 flex-1 flex-col pb-[calc(64px+env(safe-area-inset-bottom))] lg:overflow-y-auto lg:pb-0">
          <Page goTo={setTab} />
        </main>
      </div>

      {/* Phone: bottom tab bar */}
      <nav
        aria-label="Sections"
        className="fixed inset-x-0 bottom-0 z-[1100] grid grid-cols-5 border-t border-line bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            aria-current={tab === t.id ? 'page' : undefined}
            className={cx('flex h-16 flex-col items-center justify-center gap-1 text-[11px]', tab === t.id ? 'text-ink' : 'text-muted')}
          >
            <span className={cx('rounded-full px-4 py-1 transition-colors', tab === t.id && 'bg-ink text-paper')}>
              <t.Icon size={20} strokeWidth={tab === t.id ? 2.2 : 1.8} />
            </span>
            {t.short}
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
      className={cx('flex w-[72px] flex-col items-center gap-1 rounded-xl py-2 text-[11px]', active ? 'text-ink' : 'text-muted hover:text-ink')}
    >
      <span className={cx('rounded-full px-4 py-1.5 transition-colors', active ? 'bg-ink text-paper' : 'hover:bg-card')}>
        <Icon size={20} strokeWidth={active ? 2.2 : 1.8} />
      </span>
      {label}
    </button>
  );
}
