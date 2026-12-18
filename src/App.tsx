import { useState } from 'react';
import { Authenticator } from '@aws-amplify/ui-react';
import { localMode } from './lib/amplify';
import { cx } from './lib/ui';
import type { TabId } from './lib/nav';
import { TodayPage } from './modules/today/TodayPage';
import { FogPage } from './modules/fog/FogPage';
import { AirPage } from './modules/air/AirPage';
import { KitchenPage } from './modules/kitchen/KitchenPage';
import { ReliefPage } from './modules/relief/ReliefPage';

const TABS = [
  { id: 'today', label: 'Today', Page: TodayPage },
  { id: 'fog', label: 'Fog Watch', Page: FogPage },
  { id: 'air', label: 'Clear Air', Page: AirPage },
  { id: 'kitchen', label: 'Kitchen', Page: KitchenPage },
  { id: 'relief', label: 'Blanket Run', Page: ReliefPage },
] as const satisfies readonly { id: TabId; label: string; Page: unknown }[];

export default function App() {
  if (localMode) return <Shell email="Local preview" />;
  return (
    <Authenticator>
      {({ signOut, user }) => <Shell email={user?.signInDetails?.loginId} onSignOut={signOut} />}
    </Authenticator>
  );
}

function Shell({ email, onSignOut }: { email?: string; onSignOut?: () => void }) {
  const [tab, setTab] = useState<TabId>('today');
  const { Page } = TABS.find((t) => t.id === tab)!;
  return (
    <div className="min-h-screen">
      {localMode && (
        <div className="bg-frost px-4 py-1.5 text-center text-xs">
          Local preview with sample data. Changes stay in this tab and reset on reload; nothing is sent to AWS.
        </div>
      )}
      <header className="sticky top-0 z-[1000] border-b border-line bg-paper/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <span className="font-display text-xl">Snowbear</span>
          <nav className="flex flex-wrap gap-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={cx(
                  'rounded-lg px-3 py-1.5 text-sm',
                  tab === t.id ? 'bg-ink text-white' : 'text-ink hover:bg-white',
                )}
              >
                {t.label}
              </button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm text-muted">
            <span className="hidden sm:inline">{email}</span>
            {onSignOut && (
              <button className="underline" onClick={onSignOut}>
                Sign out
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">
        <Page goTo={setTab} />
      </main>
    </div>
  );
}
