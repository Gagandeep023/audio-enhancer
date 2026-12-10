export interface Peaks {
  /** Most negative sample in each bucket. */
  min: Float32Array;
  /** Most positive sample in each bucket. */
  max: Float32Array;
  /** RMS of each bucket, which reads as the body of the waveform. */
  rms: Float32Array;
  buckets: number;
}

/**
 * Reduces audio to one min/max/RMS triplet per pixel column.
 *
 * Min and max are kept rather than just amplitude because a waveform drawn
 * from absolute values hides asymmetry and DC offset, which are exactly the
 * things a rumble filter is there to fix.
 */
export function computePeaks(
  channels: readonly Float32Array[],
  buckets: number,
): Peaks {
  const safeBuckets = Math.max(1, Math.floor(buckets));
  const min = new Float32Array(safeBuckets);
  const max = new Float32Array(safeBuckets);
  const rms = new Float32Array(safeBuckets);
  if (channels.length === 0 || channels[0].length === 0) {
    return { min, max, rms, buckets: safeBuckets };
  }

  const frames = channels[0].length;
  const perBucket = frames / safeBuckets;

  for (let b = 0; b < safeBuckets; b++) {
    const start = Math.floor(b * perBucket);
    const end = Math.min(frames, Math.max(start + 1, Math.floor((b + 1) * perBucket)));

    let lowest = Infinity;
    let highest = -Infinity;
    let sumSquares = 0;
    let count = 0;

    for (const channel of channels) {
      for (let i = start; i < end; i++) {
        const v = channel[i];
        if (v < lowest) lowest = v;
        if (v > highest) highest = v;
        sumSquares += v * v;
        count++;
      }
    }

    min[b] = lowest === Infinity ? 0 : lowest;
    max[b] = highest === -Infinity ? 0 : highest;
    rms[b] = count === 0 ? 0 : Math.sqrt(sumSquares / count);
  }

  return { min, max, rms, buckets: safeBuckets };
}

/**
 * Resamples the per-frame VAD track onto the waveform's buckets, so the
 * shaded speech regions line up with the audio under them.
 */
export function vadToBuckets(
  vad: Float32Array,
  frameSize: number,
  totalFrames: number,
  buckets: number,
): Float32Array {
  const safeBuckets = Math.max(1, Math.floor(buckets));
  const out = new Float32Array(safeBuckets);
  if (vad.length === 0 || totalFrames === 0) return out;

  const framesPerBucket = totalFrames / safeBuckets / frameSize;
  for (let b = 0; b < safeBuckets; b++) {
    const start = Math.floor(b * framesPerBucket);
    const end = Math.min(vad.length, Math.max(start + 1, Math.floor((b + 1) * framesPerBucket)));
    let highest = 0;
    for (let f = start; f < end; f++) {
      if (vad[f] > highest) highest = vad[f];
    }
    out[b] = highest;
  }
  return out;
}
