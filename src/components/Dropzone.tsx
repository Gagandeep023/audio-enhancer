import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './Dropzone.module.css';
import { LockIcon, MicIcon, TextIcon, TuneIcon, UploadIcon, WaveIcon } from './Icons';
import {
  ACCEPT_ATTRIBUTE,
  AUDIO_EXTENSIONS,
  VIDEO_EXTENSIONS,
  isRecognized,
} from '@gagandeep023/audio-enhancer/media';

/** What the visitor came to do, so the right panel can be revealed. */
export type Intent = 'enhance' | 'transcribe' | 'pitch';

interface DropzoneProps {
  /** Preselected by the URL, so a deep link says what it is for. */
  activeIntent?: Intent;
  onFile: (file: File, intent: Intent) => void;
  onRecord: () => void;
  onSpeak: () => void;
  disabled?: boolean;
  recordingSupported: boolean;
}

export function Dropzone({
  activeIntent = 'enhance',
  onFile,
  onRecord,
  onSpeak,
  disabled,
  recordingSupported,
}: DropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [rejected, setRejected] = useState<string | null>(null);
  /**
   * dragenter/dragleave fire for every child element, so a plain boolean
   * flickers as the pointer moves across the zone. Counting them does not.
   */
  const dragDepth = useRef(0);

  // Remembers which button opened the picker, so the file lands on the
  // panel the visitor actually wanted rather than the default one.
  const intentRef = useRef<Intent>(activeIntent);
  // A pasted /transcribe link should still do the right thing if the
  // visitor drags a file in rather than using the button.
  useEffect(() => {
    intentRef.current = activeIntent;
  }, [activeIntent]);

  const accept = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      if (!isRecognized(file)) {
        setRejected(
          `${file.name} is not an audio or video file this tool can read.`,
        );
        return;
      }
      setRejected(null);
      onFile(file, intentRef.current);
    },
    [onFile],
  );

  const pick = (intent: Intent) => {
    intentRef.current = intent;
    inputRef.current?.click();
  };

  return (
    <>
      <div className={styles.hero}>
        <h1 className={styles.title}>
          Make any recording
          <br />
          <span className={styles.titleAccent}>quiet, clear, and loud enough</span>
        </h1>
        <p className={styles.subtitle}>
          Strip out hiss, hum, fans and traffic, then lift a thin or distant
          voice up to a real broadcast loudness. Everything runs inside this
          browser tab, so nothing is uploaded anywhere.
        </p>
      </div>

      <div
        className={`${styles.zone} ${dragging ? styles.zoneActive : ''}`}
        onDragEnter={(event) => {
          event.preventDefault();
          dragDepth.current++;
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          event.preventDefault();
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          accept(event.dataTransfer.files[0]);
        }}
      >
        <div className={styles.zoneIcon}>
          <UploadIcon size={22} />
        </div>
        <div className={styles.zoneTitle}>Drop an audio or video file here</div>
        <div className={styles.zoneHint}>
          Nothing leaves your machine. The file is decoded, cleaned and encoded
          by this page itself, with no server in the loop.
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primary}
            disabled={disabled}
            onClick={() => pick('enhance')}
          >
            <UploadIcon />
            Clean up a file
          </button>
          {recordingSupported && (
            <button
              type="button"
              className={styles.secondary}
              disabled={disabled}
              onClick={onRecord}
            >
              <MicIcon />
              Record from a microphone
            </button>
          )}
          <button
            type="button"
            className={`${styles.secondary} ${activeIntent === 'transcribe' ? styles.secondaryActive : ''}`}
            disabled={disabled}
            onClick={() => pick('transcribe')}
          >
            <TextIcon />
            Turn speech into text
          </button>
          <button
            type="button"
            className={styles.secondary}
            disabled={disabled}
            onClick={onSpeak}
          >
            <WaveIcon />
            Make speech from text
          </button>
          <button
            type="button"
            className={`${styles.secondary} ${activeIntent === 'pitch' ? styles.secondaryActive : ''}`}
            disabled={disabled}
            onClick={() => pick('pitch')}
          >
            <TuneIcon />
            Correct the pitch
          </button>
        </div>

        <input
          ref={inputRef}
          type="file"
          className={styles.hiddenInput}
          accept={ACCEPT_ATTRIBUTE}
          onChange={(event) => {
            accept(event.target.files?.[0]);
            // Cleared so picking the same file twice fires change again.
            event.target.value = '';
          }}
        />

        {rejected && <div className={styles.zoneHint}>{rejected}</div>}
      </div>

      <div className={styles.formats}>
        {[...AUDIO_EXTENSIONS, ...VIDEO_EXTENSIONS].slice(0, 16).map((ext) => (
          <span key={ext} className={styles.chip}>
            {ext}
          </span>
        ))}
      </div>

      <div className={styles.pitch}>
        <div className={styles.pitchCard}>
          <h3>
            <WaveIcon className={styles.pitchIcon} />
            Noise out, voice intact
          </h3>
          <p>
            A recurrent neural network separates speech from steady background
            noise frame by frame. A strength control blends the result against
            your original, so you can stop short of the over-processed,
            underwater sound that full suppression gives.
          </p>
        </div>
        <div className={styles.pitchCard}>
          <h3>
            <WaveIcon className={styles.pitchIcon} />
            Quiet made loud, properly
          </h3>
          <p>
            Level is set by measured loudness (EBU R128 / ITU-R BS.1770), not by
            peak. One stray click cannot hijack the gain, so a distant or thin
            voice lands exactly where podcasts and social video expect it.
          </p>
        </div>
        <div className={styles.pitchCard}>
          <h3>
            <LockIcon className={styles.pitchIcon} />
            No upload, no account
          </h3>
          <p>
            There is no server to send anything to, so there is no file size
            ceiling beyond what your own machine's memory allows. Cleaning
            up works offline once the page has loaded. Transcription is the
            one exception: it downloads a speech model the first time, and
            even then your audio stays here.
          </p>
        </div>
      </div>
    </>
  );
}
