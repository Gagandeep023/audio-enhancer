import styles from './StatsPanel.module.css';
import type { RenderStats } from '@gagandeep023/audio-enhancer/worker';

interface StatsPanelProps {
  stats: RenderStats | null;
}

const signed = (value: number, digits = 1) =>
  `${value > 0 ? '+' : ''}${value.toFixed(digits)}`;

export function StatsPanel({ stats }: StatsPanelProps) {
  if (!stats) return null;

  const {
    noiseReductionDb,
    lufsBefore,
    lufsAfter,
    gainAppliedDb,
    compressorReductionDb,
    limiterReductionDb,
    roomReductionDb,
    peak,
  } = stats;

  return (
    <div className={styles.grid}>
      <div className={`${styles.card} ${styles.cardHero}`}>
        <div className={styles.label}>Noise floor</div>
        <div className={`${styles.value} ${styles.valueAccent}`}>
          {noiseReductionDb === null
            ? '--'
            : `${noiseReductionDb > 0 ? '-' : '+'}${Math.abs(noiseReductionDb).toFixed(1)} dB`}
        </div>
        <div className={styles.detail}>
          {noiseReductionDb === null
            ? 'no speech-free audio to measure'
            : 'measured between words'}
        </div>
      </div>

      <div className={`${styles.card} ${styles.cardHero}`}>
        <div className={styles.label}>Loudness</div>
        <div className={styles.value}>
          {lufsAfter === null ? '--' : `${lufsAfter.toFixed(1)}`}
          <span className={styles.valueMuted}> LUFS</span>
        </div>
        <div className={styles.detail}>
          {lufsBefore === null ? (
            'input too quiet to measure'
          ) : (
            <>
              <span className={styles.before}>{lufsBefore.toFixed(1)}</span>
              <span className={styles.arrow}>&rarr;</span>
              {lufsAfter === null ? '--' : lufsAfter.toFixed(1)}
            </>
          )}
        </div>
      </div>

      <div className={styles.card}>
        <div className={styles.label}>Gain applied</div>
        <div className={styles.value}>
          {signed(gainAppliedDb)}
          <span className={styles.valueMuted}> dB</span>
        </div>
        <div className={styles.detail}>
          {gainAppliedDb === 0 ? 'level untouched' : 'to reach the target'}
        </div>
      </div>

      <div className={styles.card}>
        <div className={styles.label}>Dynamics</div>
        <div className={styles.value}>
          {compressorReductionDb > 0 ? `-${compressorReductionDb.toFixed(1)}` : '0.0'}
          <span className={styles.valueMuted}> dB</span>
        </div>
        <div className={styles.detail}>
          peak compression
          {limiterReductionDb > 0 && ` · limiter -${limiterReductionDb.toFixed(1)} dB`}
          {roomReductionDb > 0 && ` · room -${roomReductionDb.toFixed(1)} dB`}
        </div>
      </div>

      <div className={styles.card}>
        <div className={styles.label}>Output peak</div>
        <div className={styles.value}>
          {(20 * Math.log10(Math.max(peak, 1e-6))).toFixed(1)}
          <span className={styles.valueMuted}> dBFS</span>
        </div>
        <div className={styles.detail}>
          {peak >= 0.999 ? 'at full scale' : 'headroom intact'}
        </div>
      </div>
    </div>
  );
}
