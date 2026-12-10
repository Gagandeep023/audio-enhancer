import { useState } from 'react';
import styles from './Transcribe.module.css';
import { DownloadIcon, SpinnerIcon, WaveIcon } from './Icons';
import { Progress } from './Progress';
import { TRANSCRIPT_FORMATS, wordCount, type TranscriptFormat } from '@gagandeep023/audio-enhancer';
import { formatBytes, formatDuration } from '@gagandeep023/audio-enhancer/media';
import {
  WHISPER_MODELS,
  type TranscriptionState,
  type TranscribeSource,
} from '../hooks/useTranscription';

interface TranscribeProps {
  transcription: TranscriptionState;
  baseName: string;
  currentTime: number;
  disabled: boolean;
  onSeek: (seconds: number) => void;
}

/** A deliberately short list: these cover most of what lands here. */
const LANGUAGES: Array<{ value: string | null; label: string }> = [
  { value: null, label: 'Detect automatically' },
  { value: 'english', label: 'English' },
  { value: 'hindi', label: 'Hindi' },
  { value: 'spanish', label: 'Spanish' },
  { value: 'french', label: 'French' },
  { value: 'german', label: 'German' },
  { value: 'portuguese', label: 'Portuguese' },
  { value: 'arabic', label: 'Arabic' },
  { value: 'japanese', label: 'Japanese' },
  { value: 'chinese', label: 'Chinese' },
];

const FORMAT_LABELS: Record<TranscriptFormat, string> = {
  txt: 'Plain text',
  'txt-timestamped': 'Text + timestamps',
  srt: 'SRT subtitles',
  vtt: 'WebVTT',
};

const stageLabel = (stage: string, detail?: string) => {
  if (detail) return detail.charAt(0).toUpperCase() + detail.slice(1);
  if (stage === 'download') return 'Downloading the speech model';
  if (stage === 'warmup') return 'Preparing the model';
  return 'Transcribing';
};

export function Transcribe({
  transcription,
  baseName,
  currentTime,
  disabled,
  onSeek,
}: TranscribeProps) {
  const [format, setFormat] = useState<TranscriptFormat>('txt-timestamped');
  const [copied, setCopied] = useState(false);
  const {
    transcript,
    running,
    error,
    progress,
    model,
    language,
    translate,
    source,
  } = transcription;

  const busy = disabled || running;

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <span className={styles.title}>Transcribe</span>
        <div className={styles.spacer} />
        {transcript && (
          <button
            type="button"
            className={styles.ghost}
            onClick={transcription.clear}
            disabled={running}
          >
            Clear
          </button>
        )}
        <button
          type="button"
          className={styles.run}
          disabled={busy}
          onClick={() => void transcription.run()}
        >
          {running ? <SpinnerIcon className={styles.spin} /> : <WaveIcon />}
          {running ? 'Working...' : transcript ? 'Transcribe again' : 'Transcribe'}
        </button>
      </div>

      <div className={styles.options}>
        <div className={styles.field}>
          <span className={styles.label}>Model</span>
          <div className={styles.segmented}>
            {(Object.keys(WHISPER_MODELS) as Array<keyof typeof WHISPER_MODELS>).map(
              (name) => (
                <button
                  key={name}
                  type="button"
                  className={`${styles.segment} ${
                    model === name ? styles.segmentActive : ''
                  }`}
                  disabled={running}
                  onClick={() => transcription.setModel(name)}
                  aria-pressed={model === name}
                >
                  {WHISPER_MODELS[name].label}
                </button>
              ),
            )}
          </div>
          <div className={styles.note}>
            {WHISPER_MODELS[model].note} Downloads{' '}
            {formatBytes(WHISPER_MODELS[model].approxBytes)} once, then cached
            by the browser.
          </div>
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="transcribe-language">
            Language
          </label>
          <select
            id="transcribe-language"
            className={styles.select}
            value={language ?? ''}
            disabled={running}
            onChange={(event) =>
              transcription.setLanguage(event.target.value || null)
            }
          >
            {LANGUAGES.map((option) => (
              <option key={option.label} value={option.value ?? ''}>
                {option.label}
              </option>
            ))}
          </select>
          <div className={styles.note}>
            Naming the language is more reliable than letting the model guess,
            especially on short or noisy clips.
          </div>
        </div>

        <div className={styles.field}>
          <span className={styles.label}>Transcribe from</span>
          <div className={styles.segmented}>
            {(['enhanced', 'original'] as TranscribeSource[]).map((option) => (
              <button
                key={option}
                type="button"
                className={`${styles.segment} ${
                  source === option ? styles.segmentActive : ''
                }`}
                disabled={running}
                onClick={() => transcription.setSource(option)}
                aria-pressed={source === option}
              >
                {option === 'enhanced' ? 'Enhanced' : 'Original'}
              </button>
            ))}
          </div>
          <div className={styles.note}>
            Try both. Whisper is already trained to cope with noise, so
            cleaning the audio first often changes the transcript very
            little, and heavy denoising can even strip cues it was using.
          </div>
        </div>

        <div className={styles.field}>
          <span className={styles.label}>Output</span>
          <div className={styles.segmented}>
            <button
              type="button"
              className={`${styles.segment} ${!translate ? styles.segmentActive : ''}`}
              disabled={running}
              onClick={() => transcription.setTranslate(false)}
              aria-pressed={!translate}
            >
              Same language
            </button>
            <button
              type="button"
              className={`${styles.segment} ${translate ? styles.segmentActive : ''}`}
              disabled={running}
              onClick={() => transcription.setTranslate(true)}
              aria-pressed={translate}
            >
              English
            </button>
          </div>
          <div className={styles.note}>
            Whisper can translate as it listens, so non-English speech comes
            out as English text.
          </div>
        </div>
      </div>

      <div className={styles.body}>
        {progress && (
          <Progress
            progress={{
              label: stageLabel(progress.stage, progress.detail),
              fraction: progress.fraction,
            }}
          />
        )}

        {error && <div className={styles.error}>{error}</div>}

        {!transcript && !running && !error && (
          <div className={styles.empty}>
            Runs a Whisper speech model inside this tab. The model itself is
            downloaded from Hugging Face the first time and then cached by
            the browser, so this one feature needs the network; your audio
            is never part of that, and never leaves the machine.
          </div>
        )}

        {transcript && (
          <>
            <div className={styles.summary}>
              <span>{wordCount(transcript.text)} words</span>
              <span>{transcript.segments.length} segments</span>
              <span>{formatDuration(transcript.duration)}</span>
              {transcript.language && <span>{transcript.language}</span>}
            </div>

            <div className={styles.transcript}>
              {transcript.segments.map((segment, index) => {
                const end = segment.end ?? transcript.duration;
                const active = currentTime >= segment.start && currentTime < end;
                return (
                  <button
                    key={`${segment.start}-${index}`}
                    type="button"
                    className={`${styles.line} ${active ? styles.lineActive : ''}`}
                    onClick={() => onSeek(segment.start)}
                    title="Jump to this point"
                  >
                    <span className={styles.stamp}>
                      {formatDuration(segment.start)}
                    </span>
                    <span className={styles.text}>{segment.text.trim()}</span>
                  </button>
                );
              })}
            </div>

            <div className={styles.exports}>
              <select
                className={styles.select}
                style={{ width: 'auto' }}
                value={format}
                onChange={(event) =>
                  setFormat(event.target.value as TranscriptFormat)
                }
                aria-label="Transcript format"
              >
                {TRANSCRIPT_FORMATS.map((option) => (
                  <option key={option} value={option}>
                    {FORMAT_LABELS[option]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={styles.run}
                onClick={() => transcription.download(format, `${baseName}-transcript`)}
              >
                <DownloadIcon />
                Download
              </button>
              <button
                type="button"
                className={styles.ghost}
                onClick={() => {
                  void transcription.copy(format).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  });
                }}
              >
                Copy
              </button>
              {copied && <span className={styles.copied}>Copied</span>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
