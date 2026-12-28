import { useState } from 'react';

export function PanelToggle({ label }: { label: string }) {
  const [expanded, setExpanded] = useState(true);
  return (
    <button
      type="button"
      className="panel-toggle"
      aria-label={(expanded ? 'Collapse ' : 'Expand ') + label}
      aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}
    >
      {expanded ? '⌃' : '⌄'}
    </button>
  );
}
