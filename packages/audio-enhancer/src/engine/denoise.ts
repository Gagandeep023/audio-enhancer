import { FRAME_SIZE, RNNOISE_DELAY, SAMPLE_RATE } from './constants';
import { RnnoiseChannel, loadRnnoise } from './rnnoise';
import type { RnnoisePass } from './types';

/** RNNOISE_DELAY is an exact multiple of FRAME_SIZE, which keeps alignment integral. */
const DELAY_FRAMES = RNNOISE_DELAY / FRAME_SIZE;

export interface PassProgress {
  (fraction: number): void;
}

/**
 * The expensive stage: runs every sample through rnnoise once and keeps the
 * fully-denoised result. Everything the user can drag afterwards (strength,
 * rumble, normalize) is a cheap remix of this against the original, so the
 * neural net never runs twice for the same file.
 *
 * `dry` must be 48 kHz, since that is the only rate rnnoise accepts.
 */
export function runRnnoise(
  dry: readonly Float32Array[],
  sampleRate: number,
  onProgress?: PassProgress,
): RnnoisePass {
  if (sampleRate !== SAMPLE_RATE) {
    throw new Error(`rnnoise requires ${SAMPLE_RATE} Hz, got ${sampleRate}`);
  }
  if (dry.length === 0) throw new Error('no channels to process');

  const length = dry[0].length;
  for (const ch of dry) {
    if (ch.length !== length) throw new Error('channels must be equal length');
  }

  // Two extra frames of silence flush the tail out of rnnoise's delay line.
  const totalFrames = Math.ceil((length + RNNOISE_DELAY) / FRAME_SIZE);
  const vadFrames = Math.max(1, Math.ceil(length / FRAME_SIZE));

  const wet = dry.map(() => new Float32Array(length));
  const vad = new Float32Array(vadFrames);

  const mod = loadRnnoise();
  const frameIn = new Float32Array(FRAME_SIZE);
  const frameOut = new Float32Array(FRAME_SIZE);
  const totalWork = dry.length * totalFrames;
  let done = 0;

  for (let c = 0; c < dry.length; c++) {
    const source = dry[c];
    const target = wet[c];
    const channel = new RnnoiseChannel(mod);
    try {
      for (let f = 0; f < totalFrames; f++) {
        const offset = f * FRAME_SIZE;
        for (let i = 0; i < FRAME_SIZE; i++) {
          const src = offset + i;
          frameIn[i] = src < length ? source[src] : 0;
        }

        const probability = channel.process(frameIn, frameOut);

        // frameOut lags its input by RNNOISE_DELAY samples, so shift it back.
        const writeBase = offset - RNNOISE_DELAY;
        const from = Math.max(0, -writeBase);
        const to = Math.min(FRAME_SIZE, length - writeBase);
        for (let i = from; i < to; i++) {
          target[writeBase + i] = frameOut[i];
        }

        // The probability describes the frame rnnoise just emitted, which is
        // DELAY_FRAMES behind the one that was fed in.
        const vadIndex = f - DELAY_FRAMES;
        if (vadIndex >= 0 && vadIndex < vadFrames) {
          vad[vadIndex] = Math.max(vad[vadIndex], probability);
        }

        done++;
        if (onProgress && (done & 0x3f) === 0) onProgress(done / totalWork);
      }
    } finally {
      channel.destroy();
    }
  }

  onProgress?.(1);
  return { wet, vad, sampleRate, frameSize: FRAME_SIZE };
}
