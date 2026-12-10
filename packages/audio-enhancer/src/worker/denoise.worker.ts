/// <reference lib="webworker" />
import { autotune } from '../engine/autotune';
import { runRnnoise } from '../engine/denoise';
import { integratedLoudness } from '../engine/loudness';
import { encodeMp3 } from '../engine/mp3';
import { render } from '../engine/render';
import { describeNoise, estimateNoiseProfile } from '../engine/noiseprofile';
import { lowEndTilt } from '../engine/rumble';
import type { RnnoisePass } from '../engine/types';
import { encodeWav } from '../engine/wav';
import {
  ENCODE_TARGETS,
  type EncodeFormatId,
  type WorkerRequest,
  type WorkerResponse,
  type WorkerStage,
} from './protocol';

/**
 * Holds the audio for the session so the expensive pass runs once per file.
 *
 * Lives in a worker because a ten-minute file is tens of millions of
 * samples: running rnnoise, the loudness measurement and the limiter on the
 * main thread would freeze the page for seconds at a time.
 */
let dry: Float32Array[] | null = null;
let pass: RnnoisePass | null = null;
let dryLufs: number | null = null;

const post = (message: WorkerResponse, transfer: Transferable[] = []) => {
  self.postMessage(message, transfer);
};

/**
 * Progress is throttled to roughly 20 updates a second. The DSP loops call
 * back far more often than that, and every message is a structured-clone
 * hop that the UI cannot render anyway.
 */
function throttledProgress(id: number, stage: WorkerStage) {
  let last = 0;
  return (fraction: number) => {
    const now = performance.now();
    if (fraction < 1 && now - last < 50) return;
    last = now;
    post({ type: 'progress', id, stage, fraction });
  };
}

function requirePass(): { dry: Float32Array[]; pass: RnnoisePass } {
  if (!dry || !pass) throw new Error('No audio has been analyzed yet.');
  return { dry, pass };
}

function encode(
  format: EncodeFormatId,
  channels: Float32Array[],
  sampleRate: number,
  onProgress: (fraction: number) => void,
): Uint8Array {
  switch (format) {
    case 'wav16':
      return new Uint8Array(encodeWav(channels, sampleRate, 16));
    case 'wav24':
      return new Uint8Array(encodeWav(channels, sampleRate, 24));
    case 'mp3-192':
      return encodeMp3(channels, sampleRate, 192, onProgress);
    case 'mp3-320':
      return encodeMp3(channels, sampleRate, 320, onProgress);
  }
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;

  try {
    switch (request.type) {
      case 'analyze': {
        dry = request.channels;
        const onProgress = throttledProgress(request.id, 'analyze');
        pass = runRnnoise(dry, request.sampleRate, onProgress);
        dryLufs = integratedLoudness(dry, request.sampleRate);
        const tiltDb = lowEndTilt(dry, request.sampleRate);
        const profile = estimateNoiseProfile(dry, request.sampleRate);
        const noise = profile ? describeNoise(profile) : null;

        // The VAD track is copied because the original stays behind to drive
        // every later noise-floor measurement.
        const vad = Float32Array.from(pass.vad);
        post(
          {
            type: 'analyzed',
            id: request.id,
            vad,
            frameSize: pass.frameSize,
            sampleRate: pass.sampleRate,
            channelCount: dry.length,
            frames: dry[0].length,
            dryLufs,
            tiltDb,
            noise,
          },
          [vad.buffer],
        );
        break;
      }

      case 'render': {
        const state = requirePass();
        const result = render(state.dry, state.pass, request.options, { dryLufs });
        const { channels, ...stats } = result;
        post(
          { type: 'rendered', id: request.id, channels, stats },
          // Transferred, not cloned: these are the only copy the main thread
          // needs, and cloning would double peak memory for a moment.
          channels.map((channel) => channel.buffer),
        );
        break;
      }

      case 'encode': {
        const state = requirePass();
        const result = render(state.dry, state.pass, request.options, { dryLufs });
        const onProgress = throttledProgress(request.id, 'encode');
        const data = encode(
          request.format,
          result.channels,
          result.sampleRate,
          onProgress,
        );
        const target = ENCODE_TARGETS[request.format];
        post(
          {
            type: 'encoded',
            id: request.id,
            data,
            mimeType: target.mimeType,
            extension: target.extension,
          },
          [data.buffer],
        );
        break;
      }

      case 'autotune': {
        const state = requirePass();
        const onProgress = throttledProgress(request.id, 'autotune');
        onProgress(0);
        const rendered = render(state.dry, state.pass, request.options, { dryLufs });
        onProgress(0.3);
        const tuned = autotune(rendered.channels, request.autotune, rendered.sampleRate);
        onProgress(1);
        // The rendered audio is superseded by the tuned copy; only its
        // measurements travel back.
        const { channels: _discarded, ...stats } = rendered;
        post(
          {
            type: 'autotuned',
            id: request.id,
            channels: tuned.channels,
            stats,
            voicedFraction: tuned.voicedFraction,
            meanCorrectionCents: tuned.meanCorrectionCents,
          },
          tuned.channels.map((c) => c.buffer),
        );
        break;
      }

      case 'release': {
        dry = null;
        pass = null;
        dryLufs = null;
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
