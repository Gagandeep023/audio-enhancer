import { SILENCE_VAD_THRESHOLD } from './constants';

/**
 * RMS across only the frames the VAD marked speech-free, which is the part
 * of the signal that is noise by definition. Returns null when the clip has
 * no such frames and the noise floor therefore can't be measured.
 */
export function noiseFloorRms(
  channels: readonly Float32Array[],
  vad: Float32Array,
  frameSize: number,
  threshold = SILENCE_VAD_THRESHOLD,
): number | null {
  let sumSquares = 0;
  let count = 0;
  const length = channels[0]?.length ?? 0;

  for (let f = 0; f < vad.length; f++) {
    if (vad[f] >= threshold) continue;
    const start = f * frameSize;
    const end = Math.min(start + frameSize, length);
    for (const ch of channels) {
      for (let i = start; i < end; i++) sumSquares += ch[i] * ch[i];
    }
    count += (end - start) * channels.length;
  }

  if (count === 0) return null;
  return Math.sqrt(sumSquares / count);
}
