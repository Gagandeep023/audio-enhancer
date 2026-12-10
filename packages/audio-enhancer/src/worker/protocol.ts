import type { AutotuneOptions } from '../engine/autotune';
import type { NoiseReport } from '../engine/noiseprofile';
import type { RenderOptions, RenderResult } from '../engine/types';

/** Everything a render reports except the audio itself. */
export type RenderStats = Omit<RenderResult, 'channels'>;

export type EncodeFormatId = 'wav16' | 'wav24' | 'mp3-192' | 'mp3-320';

export type WorkerStage = 'analyze' | 'render' | 'encode' | 'autotune';

export type WorkerRequest =
  /**
   * Hands the decoded audio over and runs the neural net once. The worker
   * keeps both the original and the denoised signal so every later render
   * is a cheap remix rather than another pass.
   */
  | { type: 'analyze'; id: number; channels: Float32Array[]; sampleRate: number }
  /** Re-mixes and re-enhances from the cached pass. */
  | { type: 'render'; id: number; options: RenderOptions }
  /**
   * Renders and encodes in one step. Re-rendering costs a fraction of a
   * second and saves shipping the audio back into the worker, which would
   * mean holding another full copy of it.
   */
  | { type: 'encode'; id: number; options: RenderOptions; format: EncodeFormatId }
  /**
   * Renders, then retunes. Kept out of `render` because PSOLA runs at only
   * a few times realtime, so it must not fire on every slider move.
   */
  | {
      type: 'autotune';
      id: number;
      options: RenderOptions;
      autotune: AutotuneOptions;
    }
  /** Drops the cached audio so its memory comes back. */
  | { type: 'release'; id: number };

export type WorkerResponse =
  | { type: 'progress'; id: number; stage: WorkerStage; fraction: number }
  | {
      type: 'analyzed';
      id: number;
      vad: Float32Array;
      frameSize: number;
      sampleRate: number;
      channelCount: number;
      frames: number;
      dryLufs: number | null;
      /**
       * How far the 20-160 Hz band sits above the 300 Hz - 3.4 kHz speech
       * band, dB. Measured here because the dry channels are transferred to
       * this worker and detached on the main thread the moment they arrive.
       */
      tiltDb: number;
      /**
       * What the steady background noise is, measured from the spectrum
       * rather than from the VAD's idea of where the gaps are. Null when the
       * clip is too short to take a per-bin quantile over.
       */
      noise: NoiseReport | null;
    }
  | { type: 'rendered'; id: number; channels: Float32Array[]; stats: RenderStats }
  | {
      type: 'autotuned';
      id: number;
      channels: Float32Array[];
      stats: RenderStats;
      voicedFraction: number;
      meanCorrectionCents: number;
    }
  | { type: 'encoded'; id: number; data: Uint8Array; mimeType: string; extension: string }
  | { type: 'released'; id: number }
  | { type: 'error'; id: number; message: string };

export interface EncodeTarget {
  mimeType: string;
  extension: string;
}

export const ENCODE_TARGETS: Record<EncodeFormatId, EncodeTarget> = {
  wav16: { mimeType: 'audio/wav', extension: 'wav' },
  wav24: { mimeType: 'audio/wav', extension: 'wav' },
  'mp3-192': { mimeType: 'audio/mpeg', extension: 'mp3' },
  'mp3-320': { mimeType: 'audio/mpeg', extension: 'mp3' },
};
