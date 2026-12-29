type IconName =
  | 'dig'
  | 'world'
  | 'workshop'
  | 'drone'
  | 'capacitor'
  | 'drill-upgrade'
  | 'ore'
  | 'trophy'
  | 'expand'
  | 'collapse'
  | 'cinematic-hide-hud'
  | 'show-hud'
  | 'sound-on'
  | 'sound-muted'
  | 'sync'
  | 'recent-activity'
  | 'rank-1'
  | 'rank-2'
  | 'rank-3';

export function Icon({
  name,
  size = 24,
  variant = '',
  onError,
}: {
  name: IconName;
  size?: 16 | 24 | 32 | 48;
  variant?: '' | '-selected' | '-on-yellow';
  onError?: () => void;
}) {
  const src = `/assets/deeper/ui/deeper-ui-${name}-${size}${variant}-v02.png`;
  // Decorative images always accompany a label. Reserve their space even on failure.
  return (
    <img
      key={src}
      className="sprite"
      src={src}
      width={size}
      height={size}
      alt=""
      draggable={false}
      onError={(e) => {
        e.currentTarget.style.visibility = 'hidden';
        onError?.();
      }}
    />
  );
}
