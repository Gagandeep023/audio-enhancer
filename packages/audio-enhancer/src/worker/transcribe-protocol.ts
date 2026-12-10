import type { Transcript } from '../engine/transcript';

/** Whisper sizes worth offering in a browser. Anything larger is impractical. */
export const WHISPER_MODELS = {
  tiny: {
    id: 'onnx-community/whisper-tiny',
    label: 'Tiny',
    approxBytes: 42_000_000,
    note: 'Fastest, roughest. Fine for clear English.',
  },
  base: {
    id: 'onnx-community/whisper-base',
    label: 'Base',
    approxBytes: 79_000_000,
    note: 'The default. Noticeably better than Tiny for a modest extra download.',
  },
} as const;

export type WhisperModelName = keyof typeof WHISPER_MODELS;

export interface TranscribeOptions {
  model: WhisperModelName;
  /** Whisper language name such as 'english', or null to auto-detect. */
  language: string | null;
  /** 'transcribe' keeps the source language; 'translate' renders English. */
  task: 'transcribe' | 'translate';
}

export type TranscribeStage = 'download' | 'warmup' | 'transcribe';

export type TranscribeRequest =
  | { type: 'load'; id: number; model: WhisperModelName }
  /** `audio` must already be 16 kHz mono; it is transferred, not copied. */
  | { type: 'transcribe'; id: number; audio: Float32Array; options: TranscribeOptions }
  | { type: 'release'; id: number };

export type TranscribeResponse =
  | {
      type: 'progress';
      id: number;
      stage: TranscribeStage;
      /** Null when the step cannot report a fraction. */
      fraction: number | null;
      detail?: string;
    }
  | { type: 'loaded'; id: number; model: WhisperModelName; device: string }
  | { type: 'transcribed'; id: number; transcript: Transcript }
  | { type: 'released'; id: number }
  | { type: 'error'; id: number; message: string };
