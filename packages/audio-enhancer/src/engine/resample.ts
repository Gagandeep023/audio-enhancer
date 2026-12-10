import { Biquad } from './biquad';
import { SAMPLE_RATE } from './constants';

/** The rate every Whisper model expects. Not negotiable. */
export const SPEECH_SAMPLE_RATE = 16_000;

/** 48 kHz to 16 kHz is an exact 3:1 ratio, so no interpolation is needed. */
const DECIMATION = SAMPLE_RATE / SPEECH_SAMPLE_RATE;

/**
 * Anti-alias corner. The new Nyquist is 8 kHz; filtering at 7.2 kHz leaves a
 * little transition band while keeping every frequency speech recognition
 * cares about. Sibilance lives below this.
 */
const ANTI_ALIAS_HZ = 7_200;
const FILTER_ORDER = 6;

export function downmixToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return Float32Array.from(channels[0]);

  const frames = channels[0].length;
  const mono = new Float32Array(frames);
  for (const channel of channels) {
    for (let i = 0; i < frames; i++) mono[i] += channel[i] / channels.length;
  }
  return mono;
}

/**
 * Converts 48 kHz audio to the 16 kHz mono Float32 that speech recognition
 * expects.
 *
 * Decimating by simply taking every third sample would fold everything
 * between 8 and 24 kHz back down into the speech band as aliasing, which
 * sounds like metallic noise and measurably costs transcription accuracy.
 * A 6th-order Butterworth removes that content first.
 */
export function downsampleToSpeechRate(
  channels: readonly Float32Array[],
  sampleRate: number = SAMPLE_RATE,
): Float32Array {
  if (sampleRate !== SAMPLE_RATE) {
    throw new Error(
      `expected ${SAMPLE_RATE} Hz input, got ${sampleRate} Hz`,
    );
  }

  const mono = downmixToMono(channels);
  if (mono.length === 0) return mono;

  for (const stage of Biquad.butterworthLowPass(sampleRate, ANTI_ALIAS_HZ, FILTER_ORDER)) {
    stage.processInPlace(mono);
  }

  const out = new Float32Array(Math.floor(mono.length / DECIMATION));
  for (let i = 0; i < out.length; i++) out[i] = mono[i * DECIMATION];
  return out;
}

/** Rate the OpenVoice tone converter was trained and exported at. */
export const CONVERTER_SAMPLE_RATE = 22_050;

/** Taps either side of the centre. More is sharper and slower. */
const SINC_TAPS = 32;

const sinc = (x: number): number =>
  x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);

/** Blackman window, which keeps the stopband low enough to hide aliases. */
function blackman(t: number): number {
  const x = (t + 1) / 2; // -1..1 -> 0..1
  return 0.42 - 0.5 * Math.cos(2 * Math.PI * x) + 0.08 * Math.cos(4 * Math.PI * x);
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * Above this, caching a kernel per phase would cost more memory than the
 * arithmetic it saves, so the direct path is used instead.
 */
const MAX_CACHED_PHASES = 4096;

interface Kernels {
  /** Flattened [phase][tap]. */
  taps: Float32Array;
  perPhase: number;
  phases: number;
  halfWidth: number;
  /** Numerator of the reduced input-samples-per-output-sample ratio. */
  stepNum: number;
}

const cache = new Map<string, Kernels>();

/**
 * Precomputes one windowed-sinc kernel per distinct fractional offset.
 *
 * 48000 to 22050 reduces to 320/147, so only 147 offsets ever occur and the
 * kernel repeats every 147 output samples. Recomputing sinc and the window
 * per tap instead made resampling slower than running the neural network it
 * feeds: 3.8 s of a 1.7 s inference budget.
 */
function buildKernels(fromRate: number, toRate: number, taps: number): Kernels | null {
  const divisor = gcd(fromRate, toRate);
  const stepNum = fromRate / divisor;
  const phases = toRate / divisor;
  if (phases > MAX_CACHED_PHASES) return null;

  const cutoff = Math.min(1, toRate / fromRate);
  const halfWidth = Math.ceil(taps / cutoff);
  const perPhase = 2 * halfWidth + 1;
  const table = new Float32Array(phases * perPhase);

  for (let phase = 0; phase < phases; phase++) {
    const frac = phase / phases;
    for (let k = -halfWidth; k <= halfWidth; k++) {
      const offset = k - frac;
      table[phase * perPhase + (k + halfWidth)] =
        sinc(offset * cutoff) * blackman(offset / halfWidth) * cutoff;
    }
  }
  return { taps: table, perPhase, phases, halfWidth, stepNum };
}

/**
 * Band-limited resampling between arbitrary rates.
 *
 * 48000 to 22050 is a ratio of 2.1769, so the clean 3:1 decimation used for
 * speech recognition does not apply: there is no integer relationship to
 * exploit and every output sample lands between two input ones. This
 * reconstructs each one with a windowed sinc instead.
 *
 * When downsampling, the kernel is stretched by the ratio so the implied
 * low-pass sits at the *output* Nyquist. Skipping that is what turns
 * everything above the new Nyquist into aliases folded back over the voice.
 */
export function resample(
  input: Float32Array,
  fromRate: number,
  toRate: number,
  taps: number = SINC_TAPS,
): Float32Array {
  if (fromRate <= 0 || toRate <= 0) throw new Error('rates must be positive');
  if (fromRate === toRate) return Float32Array.from(input);
  if (input.length === 0) return new Float32Array(0);

  const ratio = toRate / fromRate;
  const outLength = Math.max(1, Math.floor(input.length * ratio));
  const out = new Float32Array(outLength);
  const last = input.length - 1;

  const key = `${fromRate}:${toRate}:${taps}`;
  let kernels = cache.get(key);
  if (kernels === undefined) {
    const built = buildKernels(fromRate, toRate, taps);
    if (built) cache.set(key, built);
    kernels = built ?? undefined;
  }

  if (kernels) {
    const { taps: table, perPhase, phases, halfWidth, stepNum } = kernels;
    for (let i = 0; i < outLength; i++) {
      // Integer arithmetic for the phase: deriving it from a float centre
      // drifts, and a drifting phase picks the wrong kernel near the end of
      // a long file.
      const scaled = i * stepNum;
      const base = Math.floor(scaled / phases);
      const phase = scaled % phases;
      const row = phase * perPhase;

      let sum = 0;
      for (let k = -halfWidth; k <= halfWidth; k++) {
        const n = base + k;
        sum += input[n < 0 ? 0 : n > last ? last : n] * table[row + (k + halfWidth)];
      }
      out[i] = sum;
    }
    return out;
  }

  // Irrational-enough ratio: compute each kernel on the spot.
  const cutoff = Math.min(1, ratio);
  const halfWidth = taps / cutoff;
  for (let i = 0; i < outLength; i++) {
    const centre = i / ratio;
    const from = Math.ceil(centre - halfWidth);
    const to = Math.floor(centre + halfWidth);
    let sum = 0;
    for (let n = from; n <= to; n++) {
      const sample = input[n < 0 ? 0 : n > last ? last : n];
      const offset = n - centre;
      sum += sample * sinc(offset * cutoff) * blackman(offset / halfWidth);
    }
    out[i] = sum * cutoff;
  }
  return out;
}

/** 48 kHz pipeline audio down to the converter's rate. */
export const toConverterRate = (input: Float32Array): Float32Array =>
  resample(input, SAMPLE_RATE, CONVERTER_SAMPLE_RATE);

/** Converter output back up to the pipeline rate. */
export const fromConverterRate = (input: Float32Array): Float32Array =>
  resample(input, CONVERTER_SAMPLE_RATE, SAMPLE_RATE);
