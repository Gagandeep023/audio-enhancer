import { SAMPLE_RATE } from './constants';

/**
 * Integrated loudness per ITU-R BS.1770-4 / EBU R128.
 *
 * Peak normalization is the wrong tool for "make this quiet recording loud":
 * one stray click sets the peak and the voice stays buried. Loudness is
 * perceptual and gated, so a target in LUFS lands where the ear expects it.
 *
 * The K-weighting coefficients below are the spec's own 48 kHz values, which
 * is the only rate this pipeline runs at.
 */

/** Stage 1: high-frequency shelf approximating the head's acoustic effect. */
const PRE_FILTER = {
  b0: 1.53512485958697,
  b1: -2.69169618940638,
  b2: 1.19839281085285,
  a1: -1.69065929318241,
  a2: 0.73248077421585,
} as const;

/** Stage 2: RLB high-pass. */
const RLB_FILTER = {
  b0: 1.0,
  b1: -2.0,
  b2: 1.0,
  a1: -1.99004745483398,
  a2: 0.99007225036621,
} as const;

/** The -0.691 dB offset calibrates the scale so a 0 dBFS tone reads 0 LUFS. */
const LUFS_OFFSET = -0.691;
const BLOCK_MS = 400;
const HOP_MS = 100;
/** A 400 ms block is exactly four 100 ms hops, which keeps the sums integral. */
const HOPS_PER_BLOCK = BLOCK_MS / HOP_MS;
/** Absolute gate: below this is silence, not quiet programme material. */
const ABSOLUTE_GATE_LUFS = -70;
/** Relative gate sits 10 LU below the ungated mean. */
const RELATIVE_GATE_LU = -10;

interface Coeffs {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;
}

/** Biquad that keeps its state across calls, so audio can be fed in chunks. */
class StatefulSection {
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  private readonly c: Coeffs;

  constructor(c: Coeffs) {
    this.c = c;
  }

  processInPlace(buf: Float32Array, length: number): void {
    const { b0, b1, b2, a1, a2 } = this.c;
    let { x1, x2, y1, y2 } = this;
    for (let i = 0; i < length; i++) {
      const x0 = buf[i];
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
      buf[i] = y0;
    }
    this.x1 = x1;
    this.x2 = x2;
    this.y1 = y1;
    this.y2 = y2;
  }
}

/** Applies both K-weighting stages to a copy of the channel. */
export function kWeight(channel: Float32Array): Float32Array {
  const out = Float32Array.from(channel);
  new StatefulSection(PRE_FILTER).processInPlace(out, out.length);
  new StatefulSection(RLB_FILTER).processInPlace(out, out.length);
  return out;
}

const blockLufs = (meanSquare: number) =>
  LUFS_OFFSET + 10 * Math.log10(Math.max(meanSquare, 1e-20));

/**
 * Integrated loudness in LUFS, or null when the clip is entirely below the
 * absolute gate, where loudness is undefined rather than zero.
 *
 * Channel weights are 1.0, which is correct for mono and for L/R stereo.
 * Wider layouts are downmixed to stereo before reaching this point, so the
 * spec's +1.5 dB surround weighting never applies.
 *
 * Energy is accumulated one 100 ms hop at a time rather than via prefix
 * sums: a ten-minute file would otherwise need an 80 MB Float64Array per
 * channel just to hold the running totals.
 */
export function integratedLoudness(
  channels: readonly Float32Array[],
  sampleRate: number = SAMPLE_RATE,
): number | null {
  if (sampleRate !== SAMPLE_RATE) {
    throw new Error(`loudness coefficients are fixed to ${SAMPLE_RATE} Hz`);
  }
  if (channels.length === 0) return null;

  const hopSize = Math.round((HOP_MS / 1000) * sampleRate);
  const blockSize = hopSize * HOPS_PER_BLOCK;
  const length = channels[0].length;
  if (length < blockSize) return null;

  const hopCount = Math.floor(length / hopSize);
  /** Sum of K-weighted squares per hop, accumulated across channels. */
  const hopEnergy = new Float64Array(hopCount);
  const scratch = new Float32Array(hopSize);

  for (const channel of channels) {
    const pre = new StatefulSection(PRE_FILTER);
    const rlb = new StatefulSection(RLB_FILTER);
    for (let k = 0; k < hopCount; k++) {
      const start = k * hopSize;
      scratch.set(channel.subarray(start, start + hopSize));
      pre.processInPlace(scratch, hopSize);
      rlb.processInPlace(scratch, hopSize);
      let sum = 0;
      for (let i = 0; i < hopSize; i++) sum += scratch[i] * scratch[i];
      hopEnergy[k] += sum;
    }
  }

  const blockCount = hopCount - (HOPS_PER_BLOCK - 1);
  if (blockCount <= 0) return null;

  const meanSquare = (b: number) => {
    let sum = 0;
    for (let h = 0; h < HOPS_PER_BLOCK; h++) sum += hopEnergy[b + h];
    return sum / blockSize;
  };

  // Absolute gate.
  let gatedSum = 0;
  let gatedCount = 0;
  for (let b = 0; b < blockCount; b++) {
    const ms = meanSquare(b);
    if (blockLufs(ms) >= ABSOLUTE_GATE_LUFS) {
      gatedSum += ms;
      gatedCount++;
    }
  }
  if (gatedCount === 0) return null;

  // Relative gate, referenced to the absolute-gated mean.
  const relativeThreshold = blockLufs(gatedSum / gatedCount) + RELATIVE_GATE_LU;
  let finalSum = 0;
  let finalCount = 0;
  for (let b = 0; b < blockCount; b++) {
    const ms = meanSquare(b);
    const lufs = blockLufs(ms);
    if (lufs >= ABSOLUTE_GATE_LUFS && lufs >= relativeThreshold) {
      finalSum += ms;
      finalCount++;
    }
  }
  if (finalCount === 0) return null;

  return blockLufs(finalSum / finalCount);
}
