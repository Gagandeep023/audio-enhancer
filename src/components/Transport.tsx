import { useEffect } from 'react';
import styles from './Transport.module.css';
import { PauseIcon, PlayIcon } from './Icons';
import type { Side } from '@gagandeep023/audio-enhancer/audio';

interface TransportProps {
  playing: boolean;
  disabled: boolean;
  side: Side;
  onToggle: () => void;
  onSide: (side: Side) => void;
}

export function Transport({
  playing,
  disabled,
  side,
  onToggle,
  onSide,
}: TransportProps) {
  /**
   * Space plays and A/B switches sides. Comparing two versions means
   * switching constantly, and reaching for the mouse each time makes the
   * difference much harder to hear.
   */
  useEffect(() => {
    if (disabled) return;
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      // Never steal keys from a control the user is actually operating.
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.code === 'Space') {
        event.preventDefault();
        onToggle();
      } else if (event.key === 'a' || event.key === 'A') {
        onSide('a');
      } else if (event.key === 'b' || event.key === 'B') {
        onSide('b');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [disabled, onSide, onToggle]);

  return (
    <div className={styles.bar}>
      <button
        type="button"
        className={styles.play}
        onClick={onToggle}
        disabled={disabled}
        aria-label={playing ? 'Pause' : 'Play'}
      >
        {playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
      </button>

      <div className={styles.toggle} role="group" aria-label="Compare original and enhanced">
        <button
          type="button"
          className={`${styles.toggleButton} ${
            side === 'a' ? styles.toggleActiveBefore : ''
          }`}
          onClick={() => onSide('a')}
          disabled={disabled}
          aria-pressed={side === 'a'}
        >
          Original
        </button>
        <button
          type="button"
          className={`${styles.toggleButton} ${
            side === 'b' ? styles.toggleActiveAfter : ''
          }`}
          onClick={() => onSide('b')}
          disabled={disabled}
          aria-pressed={side === 'b'}
        >
          Enhanced
        </button>
      </div>

      <div className={styles.spacer} />

      <div className={styles.hint}>
        <span className={styles.kbd}>space</span> play
        <span className={styles.kbd}>A</span>
        <span className={styles.kbd}>B</span> switch while it plays
      </div>
    </div>
  );
}
