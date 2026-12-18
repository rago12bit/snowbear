export type TabId = 'home' | 'today' | 'fog' | 'air' | 'kitchen' | 'relief';
export interface PageProps {
  goTo: (tab: TabId) => void;
}
