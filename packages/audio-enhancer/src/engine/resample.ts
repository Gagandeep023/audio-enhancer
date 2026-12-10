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
