const MIN_LINEAR = 1e-12;

export function toDb(linear: number): number {
  return 20 * Math.log10(Math.max(linear, MIN_LINEAR));
}

export function fromDb(db: number): number {
  return 10 ** (db / 20);
}

export function peakOf(channels: readonly Float32Array[]): number {
  let max = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      const v = Math.abs(ch[i]);
      if (v > max) max = v;
    }
  }
  return max;
}

export function rmsOf(buf: Float32Array, start = 0, end = buf.length): number {
  const n = Math.max(0, end - start);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = start; i < end; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / n);
}

export function applyGain(channels: readonly Float32Array[], gain: number): void {
  if (gain === 1) return;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) ch[i] *= gain;
  }
}

/**
 * Scales the signal so its peak lands on `targetPeak`, capped at `maxGain`
 * so a near-silent recording isn't amplified into a wall of hiss. Returns
 * the gain actually applied.
 */
export function normalizePeak(
  channels: readonly Float32Array[],
  targetPeak: number,
  maxGain: number,
): number {
  const peak = peakOf(channels);
  if (peak < MIN_LINEAR) return 1;
  const gain = Math.min(targetPeak / peak, maxGain);
  applyGain(channels, gain);
  return gain;
}

/** Hard ceiling to keep export encoders from wrapping on stray samples. */
export function clampInPlace(channels: readonly Float32Array[], ceiling = 1): void {
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      if (ch[i] > ceiling) ch[i] = ceiling;
      else if (ch[i] < -ceiling) ch[i] = -ceiling;
    }
  }
}
