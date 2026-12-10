import { useCallback, useEffect, useRef, useState } from 'react';
import { SAMPLE_RATE } from '@gagandeep023/audio-enhancer';
import { decodeAudioData } from '@gagandeep023/audio-enhancer/media';
import {
  DEFAULT_VOICE_MODELS,
  VoiceClient,
  hasWebGpu,
  type SpokenAudio,
  type VoiceBackend,
  type VoiceStage,
} from '@gagandeep023/audio-enhancer/voice';

export interface VoiceProgressState {
  stage: VoiceStage;
  fraction: number | null;
  detail?: string;
}

export interface VoiceSample {
  name: string;
  seconds: number;
}

export interface VoiceStudioState {
  text: string;
  setText: (value: string) => void;
  voice: string;
  setVoice: (value: string) => void;
  voices: Array<{ id: string; label: string }>;
  amount: number;
  setAmount: (value: number) => void;

  sample: VoiceSample | null;
  matching: boolean;
  useSample: (file: File) => Promise<void>;
  clearSample: () => void;

  /** Null until checked; false means the converter will be unusably slow. */
  webgpu: boolean | null;
  backend: VoiceBackend | null;

  running: boolean;
  progress: VoiceProgressState | null;
  error: string | null;
  result: SpokenAudio | null;

  speak: () => Promise<void>;
  download: (baseName: string) => void;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 16-bit WAV, so the result can be saved without touching the worker. */
function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const ascii = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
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
  view.setUint32(40, samples.length * 2, true);
  let at = 44;
  for (const sample of samples) {
    const v = sample > 1 ? 1 : sample < -1 ? -1 : sample;
    view.setInt16(at, Math.round(v < 0 ? v * 0x8000 : v * 0x7fff), true);
    at += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export function useVoiceStudio(): VoiceStudioState {
  const [text, setText] = useState('');
  const [voice, setVoice] = useState('af_heart');
  const [voices, setVoices] = useState<Array<{ id: string; label: string }>>([]);
  const [amount, setAmount] = useState(1);
  const [sample, setSample] = useState<VoiceSample | null>(null);
  const [matching, setMatching] = useState(false);
  const [webgpu, setWebgpu] = useState<boolean | null>(null);
  const [backend, setBackend] = useState<VoiceBackend | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<VoiceProgressState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SpokenAudio | null>(null);

  const clientRef = useRef<VoiceClient | null>(null);
  const toneRef = useRef<Float32Array | null>(null);

  useEffect(() => {
    void hasWebGpu().then(setWebgpu);
    return () => {
      clientRef.current?.dispose();
      clientRef.current = null;
    };
  }, []);

  const client = useCallback(() => {
    // The models are large and hosted separately from the app, so where
    // they live is configuration rather than a constant. Defaults to the
    // same origin; VITE_VOICE_MODELS_BASE points it elsewhere, which is
    // what makes a local build testable without a 131 MB copy in dist.
    const base = import.meta.env.VITE_VOICE_MODELS_BASE as string | undefined;
    clientRef.current ??= new VoiceClient({
      models: base
        ? { extractor: `${base}tone-extractor.onnx`, converter: `${base}tone-converter.onnx` }
        : DEFAULT_VOICE_MODELS,
    });
    return clientRef.current;
  }, []);

  const useSample = useCallback(
    async (file: File) => {
      setMatching(true);
      setError(null);
      try {
        const decoded = await decodeAudioData(await file.arrayBuffer());
        const { tone, seconds } = await client().analyseSample(
          decoded.channels,
          decoded.sampleRate,
          (fraction, stage, detail) => setProgress({ stage, fraction, detail }),
        );
        toneRef.current = tone;
        setSample({ name: file.name, seconds });
      } catch (cause) {
        setError(messageOf(cause));
      } finally {
        setMatching(false);
        setProgress(null);
      }
    },
    [client],
  );

  const clearSample = useCallback(() => {
    toneRef.current = null;
    setSample(null);
  }, []);

  const speak = useCallback(async () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setError('Type something for it to say.');
      return;
    }
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const spoken = await client().speak(
        trimmed,
        voice,
        toneRef.current,
        amount,
        (fraction, stage, detail) => setProgress({ stage, fraction, detail }),
      );
      setResult(spoken);
      if (spoken.backend) setBackend(spoken.backend);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }, [amount, client, text, voice]);

  const download = useCallback(
    (baseName: string) => {
      if (!result) return;
      const url = URL.createObjectURL(encodeWav(result.audio, result.sampleRate));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${baseName}.wav`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
    [result],
  );

  // The voice list needs the model, so it is fetched on first interest
  // rather than on mount: most visitors never open this panel.
  const loadVoices = useCallback(async () => {
    if (voices.length) return;
    try {
      setVoices(
        await client().loadVoices((fraction, stage, detail) =>
          setProgress({ stage, fraction, detail }),
        ),
      );
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setProgress(null);
    }
  }, [client, voices.length]);

  useEffect(() => {
    if (text.trim().length > 0) void loadVoices();
  }, [text, loadVoices]);

  return {
    text, setText, voice, setVoice, voices, amount, setAmount,
    sample, matching, useSample, clearSample,
    webgpu, backend,
    running, progress, error, result,
    speak, download,
  };
}

export { SAMPLE_RATE };
