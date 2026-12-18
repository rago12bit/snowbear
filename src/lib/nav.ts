export type TabId = 'today' | 'fog' | 'air' | 'kitchen' | 'relief';
export interface PageProps {
  goTo: (tab: TabId) => void;
}
