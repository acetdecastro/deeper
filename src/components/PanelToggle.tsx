import { Icon } from './Icon';
import { useState } from 'react';

export function PanelToggle({ label, onExpand }: { label: string; onExpand?: () => void }) {
  const [expanded, setExpanded] = useState(true);
  return (
    <button
      type="button"
      className="panel-toggle steel"
      aria-label={(expanded ? 'Collapse ' : 'Expand ') + label}
      aria-expanded={expanded}
      onClick={() => {
        if (!expanded) onExpand?.();
        setExpanded(!expanded);
      }}
    >
      <Icon name={expanded ? 'collapse' : 'expand'} size={16} />
    </button>
  );
}
