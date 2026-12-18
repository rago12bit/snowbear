export type TabId = 'home' | 'today' | 'fog' | 'air' | 'relief';
export interface PageProps {
  goTo: (tab: TabId) => void;
}
