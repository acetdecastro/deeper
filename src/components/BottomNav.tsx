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
              key={tab.id}
              type="button"
              onClick={() => {
                onSelectTab(tab.id);
                window.scrollTo(0, 0);
              }}
              aria-current={active ? 'page' : undefined}
            >
              <Icon name={tab.id} />
              {tab.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
