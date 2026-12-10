import { useCallback, useEffect, useRef, useState } from 'react';
import {
  downsampleToSpeechRate,
  formatTranscript,
  type Transcript,
  type TranscriptFormat,
} from '@gagandeep023/audio-enhancer';
import {
  TranscribeClient,
  WHISPER_MODELS,
  type TranscribeStage,
  type WhisperModelName,
} from '@gagandeep023/audio-enhancer/transcribe';
import type { ABPlayer } from '@gagandeep023/audio-enhancer/audio';

export type TranscribeSource = 'enhanced' | 'original';

export interface TranscribeProgressState {
  stage: TranscribeStage;
  fraction: number | null;
  detail?: string;
}

export interface TranscriptionState {
  transcript: Transcript | null;
  running: boolean;
  error: string | null;
  progress: TranscribeProgressState | null;
  device: string | null;
  model: WhisperModelName;
  setModel: (model: WhisperModelName) => void;
  language: string | null;
  setLanguage: (language: string | null) => void;
  translate: boolean;
  setTranslate: (value: boolean) => void;
  source: TranscribeSource;
  setSource: (source: TranscribeSource) => void;
  run: () => Promise<void>;
  clear: () => void;
  download: (format: TranscriptFormat, baseName: string) => void;
  copy: (format: TranscriptFormat) => Promise<void>;
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export function useTranscription(player: ABPlayer): TranscriptionState {
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<TranscribeProgressState | null>(null);
  const [device, setDevice] = useState<string | null>(null);
  const [model, setModel] = useState<WhisperModelName>('base');
  const [language, setLanguage] = useState<string | null>(null);
  const [translate, setTranslate] = useState(false);
  // Defaults to the cleaned audio because that is what the user just made,
  // not because it reliably transcribes better. Measured on a quiet, noisy
  // fixture the two were indistinguishable: Whisper is already trained for
  // noise robustness. The UI invites trying both rather than claiming a win.
  const [source, setSource] = useState<TranscribeSource>('enhanced');

  const clientRef = useRef<TranscribeClient | null>(null);

  useEffect(
    () => () => {
      clientRef.current?.dispose();
      clientRef.current = null;
    },
    [],
  );

  const run = useCallback(async () => {
    const buffer =
      source === 'enhanced' ? player.processedBuffer : player.originalBuffer;
    if (!buffer) {
      setError('There is no audio loaded to transcribe.');
      return;
    }

    setRunning(true);
    setError(null);
    setTranscript(null);
    setProgress({ stage: 'download', fraction: null });

    try {
      clientRef.current ??= new TranscribeClient();

      const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) =>
        buffer.getChannelData(c),
      );
      // Whisper wants 16 kHz mono; this also applies the anti-alias filter
      // that plain decimation would skip.
      const audio = downsampleToSpeechRate(channels, buffer.sampleRate);

      const result = await clientRef.current.transcribe(
        audio,
        { model, language, task: translate ? 'translate' : 'transcribe' },
        (fraction, stage, detail) => setProgress({ stage, fraction, detail }),
      );
      setTranscript(result);
      setDevice((current) => current ?? 'ready');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }, [language, model, player, source, translate]);

  const clear = useCallback(() => {
    setTranscript(null);
    setError(null);
  }, []);

  const download = useCallback(
    (format: TranscriptFormat, baseName: string) => {
      if (!transcript) return;
      const { text, extension, mimeType } = formatTranscript(transcript, format);
      const blob = new Blob([text], { type: `${mimeType};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${baseName}.${extension}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
    [transcript],
  );

  const copy = useCallback(
    async (format: TranscriptFormat) => {
      if (!transcript) return;
      const { text } = formatTranscript(transcript, format);
      await navigator.clipboard.writeText(text);
    },
    [transcript],
  );

  return {
    transcript,
    running,
    error,
    progress,
    device,
    model,
    setModel,
    language,
    setLanguage,
    translate,
    setTranslate,
    source,
    setSource,
    run,
    clear,
    download,
    copy,
  };
}

export { WHISPER_MODELS };
