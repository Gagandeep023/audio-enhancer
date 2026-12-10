/**
 * RNNoise operates on a fixed contract: 48 kHz mono, 480-sample frames,
 * samples scaled to the int16 range. None of these are configurable.
 */
export const SAMPLE_RATE = 48_000;
export const FRAME_SIZE = 480;
export const INT16_SCALE = 32_768;

/**
 * Algorithmic delay introduced by rnnoise_process_frame, in samples.
 *
 * Measured empirically by cross-correlating a linear chirp through the
 * library: the peak sits at exactly 960 samples (20 ms = 2 frames) with a
 * normalized correlation of 0.9994, and falls off sharply at 959/961.
 *
 * This matters because the strength control mixes the denoised signal back
 * against the original. Mixing without compensating for this delay would
 * comb-filter the result instead of blending it.
 */
export const RNNOISE_DELAY = 960;

/** Frames per second of audio, used to map frame indices to time. */
export const FRAMES_PER_SECOND = SAMPLE_RATE / FRAME_SIZE;

/** VAD probability below which a frame is treated as speech-free. */
export const SILENCE_VAD_THRESHOLD = 0.3;
