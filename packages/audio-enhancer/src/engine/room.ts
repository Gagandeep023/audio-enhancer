import { fromDb } from './gain';

/**
 * Downward expansion on the parts the voice-activity detector did not call
 * speech.
 *
 * This is the only honest lever this pipeline has against a reverberant
 * recording. RNNoise removes *steady* noise, and reverb is not steady — it
 * is a delayed copy of the speech itself, so the model leaves it alone.
 * Worse, the tool makes reverb more obvious than it was: taking away the
 * noise floor unmasks the tail that the noise used to hide, and then the
 * makeup gain amplifies it.
 *
 * Pulling the gaps down shortens the audible tail between words. It cannot
 * touch the reverb underneath the speech, and nothing short of an actual
 * dereverberation model can.
 */
export interface RoomOptions {
  /** How far to pull non-speech down, dB. 0 disables the stage. */
  depthDb: number;
  /** VAD probability at or above which a frame counts as speech. */
  threshold: number;
  /** How fast the gain opens when speech starts, ms. */
  attackMs: number;
  /** How fast it closes afterwards, ms. Slow enough not to clip word tails. */
  releaseMs: number;
}

export const DEFAULT_ROOM: RoomOptions = {
  depthDb: 0,
  threshold: 0.4,
  // Opening fast matters more than closing fast: a slow attack eats the
  // start of a word, while a slow release just lets the tail fade out.
  attackMs: 5,
  releaseMs: 220,
};

const coefficient = (timeMs: number, sampleRate: number) =>
  timeMs <= 0 ? 0 : Math.exp(-1 / ((timeMs / 1000) * sampleRate));

/**
 * Applies the expansion in place and returns the deepest attenuation that
 * was actually reached, in dB.
 *
 * The envelope is smoothed per sample rather than stepped per frame: a
 * 10 ms staircase on the gain is plainly audible as chatter.
 */
export function suppressRoom(
  channels: readonly Float32Array[],
  vad: Float32Array,
  frameSize: number,
  sampleRate: number,
  options: RoomOptions = DEFAULT_ROOM,
): number {
  if (channels.length === 0 || options.depthDb <= 0) return 0;

  const length = channels[0].length;
  const floor = fromDb(-options.depthDb);
  const attack = coefficient(options.attackMs, sampleRate);
  const release = coefficient(options.releaseMs, sampleRate);

  let gain = 1;
  let lowest = 1;

  for (let i = 0; i < length; i++) {
    const frame = (i / frameSize) | 0;
    const speech = frame < vad.length ? vad[frame] >= options.threshold : false;
    const target = speech ? 1 : floor;

    // Opening uses the attack coefficient, closing the release one.
    const smoothing = target > gain ? attack : release;
    gain = target + (gain - target) * smoothing;
    if (gain < lowest) lowest = gain;

    for (const channel of channels) channel[i] *= gain;
  }

  return -20 * Math.log10(Math.max(lowest, 1e-6));
}
