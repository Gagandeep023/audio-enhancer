import styles from './Autotune.module.css';
import { SpinnerIcon, WaveIcon } from './Icons';
import { Progress } from './Progress';
import {
  KEYS,
  SCALE_LABELS,
  type AutotuneOptions,
  type ScaleName,
} from '@gagandeep023/audio-enhancer/autotune';

export interface AutotuneState {
  options: AutotuneOptions;
  setOption: <K extends keyof AutotuneOptions>(key: K, value: AutotuneOptions[K]) => void;
  applied: boolean;
  running: boolean;
  error: string | null;
  progress: number | null;
  voicedFraction: number;
  meanCorrectionCents: number;
  apply: () => Promise<void>;
  revert: () => Promise<void>;
}

interface AutotuneProps {
  state: AutotuneState;
  disabled: boolean;
}

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled: boolean;
  format: (value: number) => string;
  note: string;
  onChange: (value: number) => void;
}

function Slider({
  label, value, min, max, step, disabled, format, note, onChange,
}: SliderProps) {
  return (
    <div className={styles.field}>
      <div className={styles.sliderHead}>
        <label className={styles.sliderLabel} htmlFor={`at-${label}`}>{label}</label>
        <span className={styles.sliderValue}>{format(value)}</span>
      </div>
      <input
        id={`at-${label}`}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <div className={styles.note}>{note}</div>
    </div>
  );
}

export function Autotune({ state, disabled }: AutotuneProps) {
  const { options, running, applied } = state;
  const busy = disabled || running;

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <span className={styles.title}>Pitch correction</span>
        {applied && <span className={styles.badge}>applied</span>}
        <div className={styles.spacer} />
        {applied && (
          <button
            type="button"
            className={styles.ghost}
            disabled={running}
            onClick={() => void state.revert()}
          >
            Remove
          </button>
        )}
        <button
          type="button"
          className={styles.apply}
          disabled={busy}
          onClick={() => void state.apply()}
        >
          {running ? <SpinnerIcon className={styles.spin} /> : <WaveIcon />}
          {running ? 'Tuning...' : applied ? 'Apply again' : 'Apply'}
        </button>
      </div>

      <div className={styles.grid}>
        <div className={styles.field}>
          <span className={styles.label}>Key and scale</span>
          <div className={styles.row}>
            <select
              className={styles.select}
              value={options.key}
              disabled={running}
              onChange={(event) =>
                state.setOption('key', event.target.value as AutotuneOptions['key'])
              }
              aria-label="Key"
            >
              {KEYS.map((key) => (
                <option key={key} value={key}>{key}</option>
              ))}
            </select>
            <select
              className={styles.select}
              value={options.scale}
              disabled={running}
              onChange={(event) =>
                state.setOption('scale', event.target.value as ScaleName)
              }
              aria-label="Scale"
            >
              {(Object.keys(SCALE_LABELS) as ScaleName[]).map((scale) => (
                <option key={scale} value={scale}>{SCALE_LABELS[scale]}</option>
              ))}
            </select>
          </div>
          <div className={styles.note}>
            Chromatic snaps to the nearest semitone and needs no key. Pick a
            real scale only if you know the one the part is in: the wrong key
            drags notes somewhere worse than where they started.
          </div>
        </div>

        <Slider
          label="Strength"
          value={options.strength}
          min={0} max={1} step={0.05}
          disabled={running}
          format={(v) => `${Math.round(v * 100)}%`}
          note="How far each note is pulled toward the scale. Full strength is the hard, obviously-tuned sound."
          onChange={(v) => state.setOption('strength', v)}
        />

        <Slider
          label="Retune speed"
          value={options.retuneMs}
          min={0} max={200} step={5}
          disabled={running}
          format={(v) => (v === 0 ? 'instant' : `${v} ms`)}
          note="How quickly the correction arrives. Near zero is the stepped effect; 40 to 120 ms just sounds like someone singing in tune."
          onChange={(v) => state.setOption('retuneMs', v)}
        />

        <Slider
          label="Tolerance"
          value={options.toleranceCents}
          min={0} max={60} step={1}
          disabled={running}
          format={(v) => `${v} cents`}
          note="A dead zone around each note. Anything already this close is left alone, which protects deliberate expression."
          onChange={(v) => state.setOption('toleranceCents', v)}
        />

        <Slider
          label="Keep vibrato"
          value={options.vibratoKeep}
          min={0} max={1} step={0.05}
          disabled={running}
          format={(v) => `${Math.round(v * 100)}%`}
          note="Vibrato is exactly the wobble the quantiser wants to flatten. Keeping it is most of the difference between tuned and synthetic."
          onChange={(v) => state.setOption('vibratoKeep', v)}
        />

        <Slider
          label="Maximum shift"
          value={options.maxShiftSemitones}
          min={0.5} max={12} step={0.5}
          disabled={running}
          format={(v) => `${v} st`}
          note="A ceiling on any single correction. Keeps one mis-detected frame from hurling a note an octave."
          onChange={(v) => state.setOption('maxShiftSemitones', v)}
        />
      </div>

      <div className={styles.footer}>
        {state.progress !== null && (
          <Progress progress={{ label: 'Retuning', fraction: state.progress }} />
        )}

        {applied && !running && (
          <div className={styles.stats}>
            <span><strong>{Math.round(state.voicedFraction * 100)}%</strong> of the audio was pitched</span>
            <span>moved by <strong>{state.meanCorrectionCents.toFixed(0)}</strong> cents on average</span>
          </div>
        )}

        {!applied && !running && state.progress === null && (
          <p className={styles.caveat}>
            Tracks the pitch, snaps it to the scale and re-spaces the waveform
            period by period, so the voice keeps its own character rather than
            turning into a chipmunk. It runs at a few times realtime, which is
            why it waits for the button instead of updating as you drag.
            Built for one voice at a time; it has nothing sensible to do with
            a full mix.
          </p>
        )}

        {state.error && <div className={styles.error}>{state.error}</div>}
      </div>
    </div>
  );
}
