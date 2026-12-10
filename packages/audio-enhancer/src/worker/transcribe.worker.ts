/// <reference lib="webworker" />
import { env, pipeline } from '@huggingface/transformers';
import { SPEECH_SAMPLE_RATE } from '../engine/resample';
import type { Transcript, TranscriptSegment } from '../engine/transcript';
import {
  WHISPER_MODELS,
  type TranscribeRequest,
  type TranscribeResponse,
  type TranscribeStage,
  type WhisperModelName,
} from './transcribe-protocol';

/**
 * Speech recognition, kept in its own worker.
 *
 * Separate from the denoise worker on purpose: the model is tens of
 * megabytes and most visitors never transcribe anything, so nothing here is
 * fetched or instantiated until the feature is actually used.
 */

/** Whisper reads 30-second windows; overlapping them avoids clipped words. */
const CHUNK_SECONDS = 30;
const STRIDE_SECONDS = 5;

type Transcriber = Awaited<ReturnType<typeof pipeline<'automatic-speech-recognition'>>>;

let transcriber: Transcriber | null = null;
let loadedModel: WhisperModelName | null = null;

const post = (message: TranscribeResponse, transfer: Transferable[] = []) =>
  self.postMessage(message, transfer);

function progress(id: number, stage: TranscribeStage) {
  let last = 0;
  return (fraction: number | null, detail?: string) => {
    const now = performance.now();
    if (fraction !== null && fraction < 1 && now - last < 80) return;
    last = now;
    post({ type: 'progress', id, stage, fraction, detail });
  };
}

async function ensureLoaded(id: number, model: WhisperModelName): Promise<string> {
  if (transcriber && loadedModel === model) return 'cached';

  if (transcriber) {
    await transcriber.dispose?.();
    transcriber = null;
    loadedModel = null;
  }

  const report = progress(id, 'download');
  // Per-file bytes, so overall progress reflects the real download rather
  // than jumping to 100% as each individual file finishes.
  const seen = new Map<string, { loaded: number; total: number }>();

  // WebGPU where available; the wasm backend is the universal fallback and
  // is still comfortably faster than realtime for base.
  const device = 'gpu' in navigator ? 'webgpu' : 'wasm';

  transcriber = await pipeline('automatic-speech-recognition', WHISPER_MODELS[model].id, {
    device,
    // int8 weights: roughly a third of the download for a difference that
    // does not show up in ordinary speech.
    dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
    progress_callback: (event: {
      status: string;
      file?: string;
      loaded?: number;
      total?: number;
    }) => {
      if (event.status !== 'progress' || !event.file) return;
      seen.set(event.file, { loaded: event.loaded ?? 0, total: event.total ?? 0 });
      let loaded = 0;
      let total = 0;
      for (const entry of seen.values()) {
        loaded += entry.loaded;
        total += entry.total;
      }
      report(total > 0 ? Math.min(loaded / total, 1) : null, 'downloading model');
    },
  });

  loadedModel = model;
  report(1, 'model ready');
  return device;
}

self.onmessage = async (event: MessageEvent<TranscribeRequest>) => {
  const request = event.data;

  try {
    switch (request.type) {
      case 'load': {
        const device = await ensureLoaded(request.id, request.model);
        post({ type: 'loaded', id: request.id, model: request.model, device });
        break;
      }

      case 'transcribe': {
        await ensureLoaded(request.id, request.options.model);
        if (!transcriber) throw new Error('the speech model failed to load');

        const report = progress(request.id, 'transcribe');
        report(null, 'listening');

        const duration = request.audio.length / SPEECH_SAMPLE_RATE;
        const output = (await transcriber(request.audio, {
          chunk_length_s: CHUNK_SECONDS,
          stride_length_s: STRIDE_SECONDS,
          return_timestamps: true,
          language: request.options.language ?? undefined,
          task: request.options.task,
        })) as {
          text?: string;
          chunks?: Array<{ timestamp: [number, number | null]; text: string }>;
        };

        const segments: TranscriptSegment[] = (output.chunks ?? []).map((chunk) => ({
          start: chunk.timestamp?.[0] ?? 0,
          end: chunk.timestamp?.[1] ?? null,
          text: chunk.text ?? '',
        }));

        const transcript: Transcript = {
          text: (output.text ?? '').trim(),
          segments,
          duration,
        };

        report(1);
        post({ type: 'transcribed', id: request.id, transcript });
        break;
      }

      case 'release': {
        await transcriber?.dispose?.();
        transcriber = null;
        loadedModel = null;
        post({ type: 'released', id: request.id });
        break;
      }
    }
  } catch (error) {
    post({
      type: 'error',
      id: request.id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};

/** Lets the host point at self-hosted model files instead of the HF CDN. */
export function configureModelHost(host: string): void {
  env.remoteHost = host;
}
