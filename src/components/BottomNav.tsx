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
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-0 inset-x-0 z-20 bg-white border-t border-neutral-300 pb-[env(safe-area-inset-bottom)]"
    >
      <div className="w-full max-w-md mx-auto grid grid-cols-3">
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              aria-current={active ? 'page' : undefined}
              className={`min-h-[52px] text-xs font-bold tracking-wider uppercase touch-manipulation cursor-pointer border-t-2 transition-colors ${
                active
                  ? 'border-neutral-900 bg-neutral-100 text-neutral-900'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800 hover:bg-neutral-50'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
