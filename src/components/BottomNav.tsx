import { Icon } from './Icon';
export type AppTab = 'dig' | 'workshop' | 'world';

interface BottomNavProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
}

const TABS: readonly { id: AppTab; label: string }[] = [
  { id: 'dig', label: 'DIG' },
  { id: 'workshop', label: 'WORKSHOP' },
  { id: 'world', label: 'WORLD' },
] as const;

export function BottomNav({ activeTab, onSelectTab }: BottomNavProps) {
  return (
    <nav aria-label="Primary navigation">
      <div>
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              className="nav-key"
              key={tab.id}
              data-tab={tab.id}
              type="button"
              onClick={() => {
                onSelectTab(tab.id);
                window.scrollTo(0, 0);
              }}
              aria-current={active ? 'page' : undefined}
            >
              <Icon name={tab.id} size={24} variant={active ? '-selected' : ''} />
              <Icon name={tab.id} size={32} variant={active ? '-selected' : ''} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
