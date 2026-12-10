import createRnnoiseModuleSync from '@jitsi/rnnoise-wasm/dist/rnnoise-sync.js';
import { FRAME_SIZE, INT16_SCALE } from './constants';

/** The subset of the Emscripten module surface this code relies on. */
export interface RnnoiseModule {
  /** Reassigned by Emscripten whenever the heap grows, so never cache it. */
  HEAPF32: Float32Array;
  _malloc(bytes: number): number;
  _free(ptr: number): void;
  /** Pass 0 for the built-in model. */
  _rnnoise_create(model: number): number;
  _rnnoise_destroy(state: number): void;
  /** Returns the frame's speech probability. `out` and `inp` may be equal. */
  _rnnoise_process_frame(state: number, out: number, inp: number): number;
}

let cachedModule: RnnoiseModule | null = null;

/**
 * Instantiates the wasm module once per thread. Synchronous because the
 * binary ships inlined, which is what lets this run inside a worker without
 * an extra fetch.
 */
export function loadRnnoise(): RnnoiseModule {
  cachedModule ??= createRnnoiseModuleSync();
  return cachedModule;
}

/**
 * One rnnoise state, which is one channel's worth of history. Stereo needs
 * two of these; sharing a single state across channels would smear each
 * channel's noise estimate into the other.
 */
export class RnnoiseChannel {
  private readonly mod: RnnoiseModule;
  private state: number;
  private ptr: number;
  private readonly base: number;

  constructor(mod: RnnoiseModule = loadRnnoise()) {
    this.mod = mod;
    this.state = mod._rnnoise_create(0);
    if (!this.state) throw new Error('rnnoise_create failed');
    this.ptr = mod._malloc(FRAME_SIZE * Float32Array.BYTES_PER_ELEMENT);
    if (!this.ptr) {
      mod._rnnoise_destroy(this.state);
      throw new Error('rnnoise frame allocation failed');
    }
    this.base = this.ptr >> 2;
  }

  /**
   * Denoises one 480-sample frame of -1..1 audio, writing the result into
   * `out`, and returns the frame's speech probability.
   *
   * The returned audio corresponds to the input delayed by RNNOISE_DELAY
   * samples; callers are responsible for realigning.
   */
  process(frame: Float32Array, out: Float32Array): number {
    if (frame.length !== FRAME_SIZE || out.length !== FRAME_SIZE) {
      throw new Error(`frames must be exactly ${FRAME_SIZE} samples`);
    }
    if (this.state === 0) throw new Error('channel already destroyed');

    const heapIn = this.mod.HEAPF32;
    for (let i = 0; i < FRAME_SIZE; i++) {
      heapIn[this.base + i] = frame[i] * INT16_SCALE;
    }

    const vad = this.mod._rnnoise_process_frame(this.state, this.ptr, this.ptr);

    // Re-read the heap view: _rnnoise_process_frame can in principle grow it.
    const heapOut = this.mod.HEAPF32;
    for (let i = 0; i < FRAME_SIZE; i++) {
      out[i] = heapOut[this.base + i] / INT16_SCALE;
    }
    return vad;
  }

  destroy(): void {
    if (this.state === 0) return;
    this.mod._free(this.ptr);
    this.mod._rnnoise_destroy(this.state);
    this.ptr = 0;
    this.state = 0;
  }
}
