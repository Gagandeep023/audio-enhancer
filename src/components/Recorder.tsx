import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './Recorder.module.css';
import { MicIcon, StopIcon } from './Icons';
import {
  formatDuration,
  MicRecorder,
  recordingExtension,
} from '@gagandeep023/audio-enhancer/media';

interface RecorderProps {
  onRecorded: (file: File) => void;
  onCancel: () => void;
}

export function Recorder({ onRecorded, onCancel }: RecorderProps) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recorderRef = useRef<MicRecorder | null>(null);

  // Releases the microphone if the component goes away mid-take, which is
  // what turns the browser's recording indicator back off.
  useEffect(
    () => () => {
      recorderRef.current?.cancel();
      recorderRef.current = null;
    },
    [],
  );

  const start = useCallback(async () => {
    setError(null);
    const recorder = new MicRecorder({
      onLevel: setLevel,
      onTick: setSeconds,
    });
    recorderRef.current = recorder;
    try {
      await recorder.start();
      setRecording(true);
    } catch (cause) {
      recorderRef.current = null;
      setError(
        cause instanceof Error && cause.name === 'NotAllowedError'
          ? 'Microphone access was declined. Allow it in the address bar to record here.'
          : cause instanceof Error
            ? cause.message
            : 'Could not start recording.',
      );
    }
  }, []);

  const stop = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    try {
      const { blob, mimeType } = await recorder.stop();
      recorderRef.current = null;
      setRecording(false);
      setLevel(0);
      if (blob.size === 0) {
        setError('That take came back empty. Try again.');
        return;
      }
      const extension = recordingExtension(mimeType);
      onRecorded(
        new File([blob], `recording.${extension}`, { type: mimeType }),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not stop recording.');
    }
  }, [onRecorded]);

  return (
    <div className={styles.panel}>
      <h2 className={styles.title}>Record from your microphone</h2>
      <p className={styles.subtitle}>
        Speak normally, at whatever distance you actually record at. Noise and
        a thin, quiet voice are exactly what this tool is for, so there is no
        need to get the take right first.
      </p>

      <div className={styles.meter}>
        <div
          className={styles.meterFill}
          style={{ width: `${Math.min(100, level * 100)}%` }}
        />
      </div>

      <div className={`${styles.timer} ${recording ? '' : styles.timerIdle}`}>
        {formatDuration(seconds)}
      </div>

      <div className={styles.actions}>
        {recording ? (
          <>
            <button type="button" className={styles.stop} onClick={() => void stop()}>
              <StopIcon size={14} />
              Stop and enhance
            </button>
            <button
              type="button"
              className={styles.cancel}
              onClick={() => {
                recorderRef.current?.cancel();
                recorderRef.current = null;
                setRecording(false);
                setLevel(0);
                setSeconds(0);
                onCancel();
              }}
            >
              Discard
            </button>
          </>
        ) : (
          <>
            <button type="button" className={styles.record} onClick={() => void start()}>
              <MicIcon />
              Start recording
            </button>
            <button type="button" className={styles.cancel} onClick={onCancel}>
              Back
            </button>
          </>
        )}
        {recording && <span className={styles.dot} aria-hidden />}
      </div>

      {error && <div className={styles.error}>{error}</div>}

      <p className={styles.rawNote}>
        The browser's own noise suppression, echo cancellation and auto gain
        are switched off for this capture. They would clean the signal before
        this tool ever saw it, and whatever they did would be baked in.
      </p>
    </div>
  );
}
