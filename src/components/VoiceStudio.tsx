import { useEffect, useMemo, useRef } from 'react';
import styles from './VoiceStudio.module.css';
import { AlertIcon, DownloadIcon, MicIcon, SpinnerIcon, UploadIcon } from './Icons';
import { Progress } from './Progress';
import { formatDuration } from '@gagandeep023/audio-enhancer/media';
import type { VoiceStudioState } from '../hooks/useVoiceStudio';

interface VoiceStudioProps {
  state: VoiceStudioState;
}

const STAGE_LABEL: Record<string, string> = {
  'tts-model': 'Downloading the speech model',
  speaking: 'Synthesising',
  'voice-model': 'Loading the voice model',
  analysing: 'Listening to your sample',
  converting: 'Matching the voice',
};

/** Minimal 16-bit WAV wrapper, so the result is playable in an <audio>. */
function wavBlob(audio: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + audio.length * 2);
  const view = new DataView(buffer);
  const ascii = (at: number, t: string) => {
    for (let i = 0; i < t.length; i++) view.setUint8(at + i, t.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + audio.length * 2, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, audio.length * 2, true);
  let at = 44;
  for (const s of audio) {
    const v = s > 1 ? 1 : s < -1 ? -1 : s;
    view.setInt16(at, Math.round(v < 0 ? v * 0x8000 : v * 0x7fff), true);
    at += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export function VoiceStudio({ state }: VoiceStudioProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  // Derived, not stored: keeping the URL in state means setting it from an
  // effect, which is an extra render for a value that is a pure function of
  // the result. Revocation still needs an effect, keyed on the URL itself.
  const objectUrl = useMemo(
    () =>
      state.result
        ? URL.createObjectURL(wavBlob(state.result.audio, state.result.sampleRate))
        : null,
    [state.result],
  );
  const busy = state.running || state.matching;

  useEffect(
    () => () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    },
    [objectUrl],
  );

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <span className={styles.title}>Text to speech</span>
        {state.webgpu === true && <span className={`${styles.badge} ${styles.badgeGood}`}>WebGPU</span>}
        {state.webgpu === false && <span className={`${styles.badge} ${styles.badgeWarn}`}>no WebGPU</span>}
        {state.backend && <span className={styles.badge}>ran on {state.backend}</span>}
        <div className={styles.spacer} />
        <button
          type="button"
          className={styles.primary}
          disabled={busy || !state.text.trim()}
          onClick={() => void state.speak()}
        >
          {state.running ? <SpinnerIcon className={styles.spin} /> : <MicIcon />}
          {state.running ? 'Working...' : 'Speak'}
        </button>
      </div>

      <div className={styles.body}>
        <textarea
          className={styles.textarea}
          placeholder="Type what you want it to say."
          value={state.text}
          disabled={busy}
          onChange={(e) => state.setText(e.target.value)}
        />

        <div className={styles.row}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="tts-voice">Voice</label>
            <select
              id="tts-voice"
              className={styles.select}
              value={state.voice}
              disabled={busy || state.voices.length === 0}
              onChange={(e) => state.setVoice(e.target.value)}
            >
              {state.voices.length === 0 && <option value={state.voice}>Loading voices...</option>}
              {state.voices.map((v) => (
                <option key={v.id} value={v.id}>{v.label}</option>
              ))}
            </select>
            <div className={styles.note}>
              The synthetic voice that speaks the text. If you add a sample
              below, this is the starting point it gets pulled away from.
            </div>
          </div>

          <div className={styles.field}>
            <span className={styles.label}>Match a voice</span>
            <div className={`${styles.sampleBox} ${state.sample ? styles.sampleActive : ''}`}>
              {state.sample ? (
                <>
                  <span className={styles.sampleName}>{state.sample.name}</span>
                  <span className={styles.sampleMeta}>{formatDuration(state.sample.seconds)}</span>
                  <div className={styles.spacer} />
                  <button type="button" className={styles.ghost} disabled={busy} onClick={state.clearSample}>
                    Remove
                  </button>
                </>
              ) : (
                <>
                  <span className={styles.sampleMeta}>No sample</span>
                  <div className={styles.spacer} />
                  <button
                    type="button"
                    className={styles.ghost}
                    disabled={busy}
                    onClick={() => fileRef.current?.click()}
                  >
                    <UploadIcon size={13} /> Choose audio
                  </button>
                </>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="audio/*,video/*"
              className={styles.hidden}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void state.useSample(file);
              }}
            />
            <div className={styles.note}>
              Around five to twenty seconds of clear speech. The recording is
              read here in the page and never uploaded.
            </div>
          </div>

          <div className={styles.field}>
            <div className={styles.sliderHead}>
              <label className={styles.label} htmlFor="tts-amount" style={{ marginBottom: 0 }}>
                How far toward it
              </label>
              <span className={styles.sliderValue}>{Math.round(state.amount * 100)}%</span>
            </div>
            <input
              id="tts-amount"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={state.amount}
              disabled={busy || !state.sample}
              onChange={(e) => state.setAmount(Number(e.target.value))}
            />
            <div className={styles.note}>
              Blends between the synthetic voice and the one you sampled, so
              you can stop short if the full match sounds wrong.
            </div>
          </div>
        </div>

        {state.progress && (
          <Progress
            progress={{
              label: state.progress.detail
                ? state.progress.detail.charAt(0).toUpperCase() + state.progress.detail.slice(1)
                : (STAGE_LABEL[state.progress.stage] ?? 'Working'),
              fraction: state.progress.fraction,
            }}
          />
        )}

        {state.webgpu === false && (
          <div className={styles.warn}>
            <AlertIcon size={15} className={styles.warnIcon} />
            <span>
              This browser has no WebGPU, so voice matching falls back to
              WebAssembly. The result is identical but roughly thirty times
              slower: a minute of speech takes about three minutes instead of
              six seconds. Plain synthesis, without a sample, is unaffected.
            </span>
          </div>
        )}

        {state.error && <div className={styles.error}>{state.error}</div>}

        {state.result && objectUrl && (
          <div className={styles.player}>
            <audio controls src={objectUrl} />
            <div className={styles.resultMeta}>
              <span>{formatDuration(state.result.seconds)}</span>
              <span>{state.result.sampleRate / 1000} kHz</span>
              {state.result.backend && <span>ran on {state.result.backend}</span>}
            </div>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.primary}
                onClick={() => state.download('speech')}
              >
                <DownloadIcon /> Download WAV
              </button>
            </div>
          </div>
        )}

        <p className={styles.consent}>
          Only sample a voice you have permission to use. Matching someone
          else's voice without their agreement is not something this is for.
        </p>
      </div>
    </div>
  );
}
