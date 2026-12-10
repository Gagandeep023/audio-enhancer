import styles from './Controls.module.css';
import {
  PRESET_NAMES,
  type LevelMode,
  type PresetName,
  type RenderOptions,
  type RumbleSuggestion,
} from '@gagandeep023/audio-enhancer';

interface ControlsProps {
  options: RenderOptions;
  preset: PresetName | 'custom';
  disabled: boolean;
  /** Set when the filter was raised automatically on load. */
  rumble: RumbleSuggestion | null;
  /** Set when the blend was pushed past the preset for a loud background. */
  autoStrength: { from: number; to: number } | null;
  onPreset: (name: PresetName) => void;
  onChange: <K extends keyof RenderOptions>(key: K, value: RenderOptions[K]) => void;
}

const PRESET_LABELS: Record<PresetName, string> = {
  original: 'Bypass',
  clean: 'Clean only',
  voice: 'Voice',
  loud: 'Loud',
  broadcast: 'Broadcast',
};

const PRESET_TITLES: Record<PresetName, string> = {
  original: 'No processing at all, for an honest reference',
  clean: 'Remove noise, leave tone and loudness alone',
  voice: 'Clean, clarify, and lift to -16 LUFS for podcasts and video',
  loud: 'Pushed to -14 LUFS for social platforms',
  broadcast: 'EBU R128 delivery at -23 LUFS',
};

const LEVEL_MODES: Array<{ id: LevelMode; label: string; title: string }> = [
  { id: 'off', label: 'Leave it', title: 'Do not touch the level' },
  { id: 'peak', label: 'Peak', title: 'Scale so the loudest sample hits the ceiling' },
  {
    id: 'loudness',
    label: 'Loudness',
    title: 'Scale so perceived loudness hits a target in LUFS',
  },
];

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled: boolean;
  format: (value: number) => string;
  note?: string;
  onChange: (value: number) => void;
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  disabled,
  format,
  note,
  onChange,
}: SliderProps) {
  return (
    <div className={styles.control}>
      <div className={styles.controlHead}>
        <label className={styles.controlLabel} htmlFor={`slider-${label}`}>
          {label}
        </label>
        <span className={styles.controlValue}>{format(value)}</span>
      </div>
      <input
        id={`slider-${label}`}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      {note && <div className={styles.controlNote}>{note}</div>}
    </div>
  );
}

export function Controls({
  options,
  preset,
  disabled,
  rumble,
  autoStrength,
  onPreset,
  onChange,
}: ControlsProps) {
  const loudnessMode = options.levelMode === 'loudness';

  return (
    <div className={styles.panel}>
      <div className={styles.presets}>
        <span className={styles.presetsLabel}>Preset</span>
        {PRESET_NAMES.map((name) => (
          <button
            key={name}
            type="button"
            title={PRESET_TITLES[name]}
            className={`${styles.preset} ${
              preset === name ? styles.presetActive : ''
            }`}
            disabled={disabled}
            onClick={() => onPreset(name)}
          >
            {PRESET_LABELS[name]}
          </button>
        ))}
        {preset === 'custom' && <span className={styles.custom}>edited</span>}
      </div>

      <div className={styles.groups}>
        <div className={styles.group}>
          <div className={styles.groupTitle}>Noise</div>

          <Slider
            label="Strength"
            value={options.strength}
            min={0}
            max={1}
            step={0.01}
            disabled={disabled}
            format={(v) => `${Math.round(v * 100)}%`}
            note="Blends the denoised signal against your original. Full strength is the quietest; backing off keeps more of the room and sounds less processed."
            onChange={(value) => onChange('strength', value)}
          />

          {autoStrength !== null && (
            <p className={styles.auto}>
              A preset normally keeps{' '}
              <strong>{Math.round((1 - autoStrength.from) * 100)}%</strong> of
              the original so the result does not sound processed. The
              background here is loud enough that the same{' '}
              {Math.round((1 - autoStrength.from) * 100)}% would still be
              audible on its own, so the blend was pushed to{' '}
              <strong>{Math.round(autoStrength.to * 100)}%</strong>. Pull it
              back if the voice sounds over-processed.
            </p>
          )}

          <Slider
            label="Rumble filter"
            value={options.highPassHz}
            min={0}
            max={300}
            step={5}
            disabled={disabled}
            format={(v) => (v === 0 ? 'off' : `${v} Hz`)}
            note={
              options.highPassOrder === 8
                ? 'Cuts handling thumps, room boom, traffic and engine rumble below the voice, at 48 dB per octave. Lower it if the voice sounds thin.'
                : 'Cuts handling thumps, room boom and proximity bass below the voice, at 24 dB per octave. Raise it if the result sounds heavy or boomy.'
            }
            onChange={(value) => onChange('highPassHz', value)}
          />

          {rumble && (
            <p className={styles.auto}>
              This recording is <strong>{rumble.tiltDb.toFixed(1)} dB louder below 160 Hz</strong>{' '}
              than it is where the words are, which is traffic, wind or engine
              rumble rather than voice. The filter was raised to{' '}
              {rumble.highPassHz} Hz at 48 dB per octave to reach it. Drag it
              back down if you would rather keep the low end.
            </p>
          )}

          <Slider
            label="Room"
            value={options.roomDb}
            min={0}
            max={24}
            step={1}
            disabled={disabled}
            format={(v) => (v === 0 ? 'off' : `-${v} dB`)}
            note="Pulls down the gaps between words, which shortens an audible reverb tail and buries what the denoiser left behind. It cannot remove reverb from underneath the speech itself; push it too far and the result starts to sound gated."
            onChange={(value) => onChange('roomDb', value)}
          />
        </div>

        <div className={styles.group}>
          <div className={styles.groupTitle}>Tone</div>
          <div className={styles.controlNote} style={{ marginBottom: 14 }}>
            Three controls reach the low end and they are not the same thing:
            the rumble filter removes, Bass tilts everything below 130 Hz, and
            Warmth is a narrow bell on 220 Hz body.
          </div>

          <Slider
            label="Bass"
            value={options.bassDb}
            min={-15}
            max={6}
            step={0.5}
            disabled={disabled}
            format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
            note="A shelf tilting everything below the corner set beneath. Pull it down if the result sounds heavy or boomy."
            onChange={(value) => onChange('bassDb', value)}
          />

          <Slider
            label="Bass corner"
            value={options.bassHz}
            min={60}
            max={500}
            step={10}
            disabled={disabled || options.bassDb === 0}
            format={(v) => `${v} Hz`}
            note="Where that shelf starts. Boom lands wherever the room and the mic distance put it, so this has to move: on a phone recording in a room it usually sits nearer 300 Hz than 100, and a shelf set too low does nothing at all. Sweep it until the heaviness goes without the voice turning thin."
            onChange={(value) => onChange('bassHz', value)}
          />

          <Slider
            label="Clarity"
            value={options.clarityDb}
            min={-6}
            max={9}
            step={0.5}
            disabled={disabled}
            format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
            note="A broad lift around 3 kHz, where consonants live. This is what makes a dull or distant voice read as clear."
            onChange={(value) => onChange('clarityDb', value)}
          />

          <Slider
            label="Warmth"
            value={options.warmthDb}
            min={-8}
            max={6}
            step={0.5}
            disabled={disabled}
            format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
            note="Body around 220 Hz. Cut it to thin out a boxy small room, raise it to add weight to a thin microphone."
            onChange={(value) => onChange('warmthDb', value)}
          />
        </div>

        <div className={styles.group}>
          <div className={styles.groupTitle}>Loudness</div>

          <div className={styles.modes} role="group" aria-label="Level mode">
            {LEVEL_MODES.map((mode) => (
              <button
                key={mode.id}
                type="button"
                title={mode.title}
                className={`${styles.mode} ${
                  options.levelMode === mode.id ? styles.modeActive : ''
                }`}
                disabled={disabled}
                onClick={() => onChange('levelMode', mode.id)}
                aria-pressed={options.levelMode === mode.id}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {loudnessMode ? (
            <Slider
              label="Target"
              value={options.targetLufs}
              min={-30}
              max={-9}
              step={0.5}
              disabled={disabled}
              format={(v) => `${v.toFixed(1)} LUFS`}
              note="-16 suits podcasts and most video, -14 matches social platforms, -23 is EBU R128 broadcast delivery."
              onChange={(value) => onChange('targetLufs', value)}
            />
          ) : (
            <Slider
              label="Peak ceiling"
              value={options.targetPeak}
              min={0.5}
              max={1}
              step={0.01}
              disabled={disabled || options.levelMode === 'off'}
              format={(v) => `${(20 * Math.log10(v)).toFixed(1)} dBFS`}
              note="Peak normalization is blunt: a single click can set the level and leave the voice quiet. Loudness mode avoids that."
              onChange={(value) => onChange('targetPeak', value)}
            />
          )}

          <Slider
            label="Gain limit"
            value={options.maxGainDb}
            min={0}
            max={48}
            step={1}
            disabled={disabled || options.levelMode === 'off'}
            format={(v) => `+${v} dB max`}
            note="A ceiling on how far a quiet file is lifted. Without it, a near-silent recording is amplified into a wall of hiss."
            onChange={(value) => onChange('maxGainDb', value)}
          />
        </div>

        <div className={styles.group}>
          <div className={styles.groupTitle}>Dynamics</div>

          <div className={styles.checkRow}>
            <input
              id="compress"
              type="checkbox"
              checked={options.compress}
              disabled={disabled}
              onChange={(event) => onChange('compress', event.target.checked)}
            />
            <label htmlFor="compress" className={styles.checkLabel}>
              Even out the level
              <span className={styles.checkNote}>
                Brings quiet passages up toward the loud ones before the gain
                stage, so the whole file sits at a usable level instead of just
                its loudest moments.
              </span>
            </label>
          </div>

          <div className={styles.checkRow}>
            <input
              id="limiter"
              type="checkbox"
              checked={options.limiter}
              disabled={disabled}
              onChange={(event) => onChange('limiter', event.target.checked)}
            />
            <label htmlFor="limiter" className={styles.checkLabel}>
              Brick-wall limiter
              <span className={styles.checkNote}>
                Catches peaks after the gain stage so nothing clips. It looks
                ahead rather than reacting late, and adds no delay.
              </span>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
