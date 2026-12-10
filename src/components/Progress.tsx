import styles from './Progress.module.css';
import type { Progress as ProgressValue } from '../hooks/useAudioSession';

interface ProgressProps {
  progress: ProgressValue;
}

export function Progress({ progress }: ProgressProps) {
  const { label, fraction } = progress;
  return (
    <div className={styles.wrap} role="status" aria-live="polite">
      <div className={styles.head}>
        <span className={styles.label}>{label}</span>
        {fraction !== null && (
          <span className={styles.percent}>{Math.round(fraction * 100)}%</span>
        )}
      </div>
      <div className={styles.track}>
        {fraction === null ? (
          // ffmpeg's download and some decodes report no fraction at all;
          // a sweeping bar is honest about that, a fake percentage is not.
          <div className={styles.indeterminate} />
        ) : (
          <div className={styles.fill} style={{ width: `${fraction * 100}%` }} />
        )}
      </div>
    </div>
  );
}
