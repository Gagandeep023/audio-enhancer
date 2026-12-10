import { useEffect, useMemo } from 'react';
import styles from './VoiceStudio.module.css';
import { DownloadIcon, MicIcon, SpinnerIcon } from './Icons';
import { Progress } from './Progress';
import { formatDuration } from '@gagandeep023/audio-enhancer/media';
import type { VoiceStudioState } from '../hooks/useVoiceStudio';

interface VoiceStudioProps {
  state: VoiceStudioState;
}

const STAGE_LABEL: Record<string, string> = {
  'tts-model': 'Downloading the speech model',
  speaking: 'Synthesising',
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
  // Derived, not stored: keeping the URL in state would mean setting it from
  // an effect, an extra render for a pure function of the result.
  const objectUrl = useMemo(
    () =>
      state.result
        ? URL.createObjectURL(wavBlob(state.result.audio, state.result.sampleRate))
        : null,
    [state.result],
  );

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
        <div className={styles.spacer} />
        <button
          type="button"
          className={styles.primary}
          disabled={state.running || !state.text.trim()}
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
          disabled={state.running}
          onChange={(e) => state.setText(e.target.value)}
        />

        <div className={styles.row}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="tts-voice">Voice</label>
            <select
              id="tts-voice"
              className={styles.select}
              value={state.voice}
              disabled={state.running || state.voices.length === 0}
              onChange={(e) => state.setVoice(e.target.value)}
            >
              {state.voices.length === 0 && <option value={state.voice}>Loading voices...</option>}
              {state.voices.map((v) => (
                <option key={v.id} value={v.id}>{v.label}</option>
              ))}
            </select>
            <div className={styles.note}>
              {state.voices.length > 0
                ? `${state.voices.length} voices, British and American, male and female.`
                : 'The voice list arrives with the model, on first use.'}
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

        {state.error && <div className={styles.error}>{state.error}</div>}

        {state.result && objectUrl && (
          <div className={styles.player}>
            <audio controls src={objectUrl} />
            <div className={styles.resultMeta}>
              <span>{formatDuration(state.result.seconds)}</span>
              <span>{state.result.sampleRate / 1000} kHz</span>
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
          The model is downloaded once and then cached. Everything after that
          happens in this tab, and nothing you type is sent anywhere.
        </p>
      </div>
    </div>
  );
}
