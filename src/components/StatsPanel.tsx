import styles from './StatsPanel.module.css';
import type { NoiseReport } from '@gagandeep023/audio-enhancer';
import type { RenderStats } from '@gagandeep023/audio-enhancer/worker';

interface StatsPanelProps {
  stats: RenderStats | null;
  /** What the steady background is, measured from the spectrum. */
  noise: NoiseReport | null;
}

const signed = (value: number, digits = 1) =>
  `${value > 0 ? '+' : ''}${value.toFixed(digits)}`;

/**
 * What the detector found, in words.
 *
 * Deliberately says what the noise *is* rather than what to do about it: the
 * controls that would fix each one are a scroll away and already explain
 * themselves, and a card that reads like an instruction is one the visitor
 * has to obey or dismiss.
 */
function noiseHeadline(noise: NoiseReport): string {
  if (noise.kind === 'quiet') return 'none';
  const what =
    noise.kind === 'hum' ? `${noise.humHz} Hz hum` : noise.kind;
  /**
   * The qualifier is not decoration. This card describes the shape of the
   * noise floor, while the rumble filter reacts to how the whole recording
   * is tilted, so a quiet room reading "rumble" next to a filter that did
   * nothing looks like a contradiction. Saying "faint" resolves it.
   */
  switch (noise.severity) {
    case 'loud':
      return `loud ${what}`;
    case 'faint':
      return `faint ${what}`;
    default:
      return what;
  }
}

function noiseDetail(noise: NoiseReport): string {
  if (noise.kind === 'quiet') return 'nothing steady in the background';
  const level = `${noise.levelDb.toFixed(1)} dBFS`;
  switch (noise.kind) {
    case 'hum':
      return `${level} · mains, ${noise.humProminenceDb.toFixed(0)} dB above the floor`;
    case 'rumble':
      return `${level} · ${noise.lowTiltDb.toFixed(0)} dB low-heavy`;
    case 'hiss':
      return `${level} · ${noise.highTiltDb.toFixed(0)} dB high-heavy`;
    case 'broadband':
      return `${level} · even across the band`;
    default:
      return level;
  }
}

export function StatsPanel({ stats, noise }: StatsPanelProps) {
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

      {noise && (
        <div className={styles.card}>
          <div className={styles.label}>Background</div>
          <div
            className={`${styles.value} ${
              noise.severity === 'loud' ? styles.valueWarn : ''
            }`}
          >
            {noiseHeadline(noise)}
          </div>
          <div className={styles.detail}>{noiseDetail(noise)}</div>
        </div>
      )}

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
