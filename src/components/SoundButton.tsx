import { useState, useSyncExternalStore } from 'react';
import { gameplayAudio } from '../audio/gameplay';
import { Icon } from './Icon';

export function SoundButton() {
  const enabled = useSyncExternalStore(gameplayAudio.subscribe, gameplayAudio.enabled);
  const [missing, setMissing] = useState(false);
  return (
    <button
      type="button"
      className="steel sound-toggle"
      data-sound-toggle=""
      aria-label="Sound"
      aria-pressed={enabled}
      title={enabled ? 'Mute sound' : 'Enable sound'}
      onClick={gameplayAudio.toggle}
    >
      {missing ? (
        <span>{enabled ? 'On' : 'Off'}</span>
      ) : (
        <Icon name={enabled ? 'sound-on' : 'sound-muted'} onError={() => setMissing(true)} />
      )}
    </button>
  );
}
