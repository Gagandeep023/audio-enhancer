import { Mp3Encoder } from '@breezystack/lamejs';

/** MP3 granule size. Feeding lame in exact multiples keeps it from re-buffering. */
const SAMPLES_PER_FRAME = 1152;

/** Bit rates lame accepts, used to validate the UI's choice. */
export const MP3_BITRATES = [96, 128, 160, 192, 256, 320] as const;
export type Mp3Bitrate = (typeof MP3_BITRATES)[number];

function toInt16(
  source: Float32Array,
  start: number,
  length: number,
  target: Int16Array,
): void {
  for (let i = 0; i < length; i++) {
    const s = source[start + i];
    const clamped = s > 1 ? 1 : s < -1 ? -1 : s;
    target[i] = Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
  }
  target.fill(0, length);
}

/** Averages anything wider than stereo down to L/R so lame can take it. */
function toMonoOrStereo(channels: readonly Float32Array[]): Float32Array[] {
  if (channels.length <= 2) return channels.slice();
  const frames = channels[0].length;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const half = Math.ceil(channels.length / 2);
  for (let c = 0; c < channels.length; c++) {
    const target = c < half ? left : right;
    const divisor = c < half ? half : channels.length - half;
    const ch = channels[c];
    for (let i = 0; i < frames; i++) target[i] += ch[i] / divisor;
  }
  return [left, right];
}

/**
 * Encodes to MP3 in pure JS. Chosen over ffmpeg for audio-only exports
 * because it is ~100 kB instead of a 25 MB wasm download, and it runs
 * happily inside the worker that already holds the audio.
 */
export function encodeMp3(
  channels: readonly Float32Array[],
  sampleRate: number,
  bitrate: number = 192,
  onProgress?: (fraction: number) => void,
): Uint8Array {
  const input = toMonoOrStereo(channels);
  if (input.length === 0) throw new Error('no channels to encode');

  const frames = input[0].length;
  const channelCount = input.length;
  const encoder = new Mp3Encoder(channelCount, sampleRate, bitrate);

  const left = new Int16Array(SAMPLES_PER_FRAME);
  const right = channelCount > 1 ? new Int16Array(SAMPLES_PER_FRAME) : left;

  const blocks: Uint8Array[] = [];
  let total = 0;
  const push = (block: Int8Array | Uint8Array) => {
    if (block.length === 0) return;
    const copy = new Uint8Array(block.buffer.slice(0, block.length));
    blocks.push(copy);
    total += copy.length;
  };

  for (let offset = 0; offset < frames; offset += SAMPLES_PER_FRAME) {
    const length = Math.min(SAMPLES_PER_FRAME, frames - offset);
    toInt16(input[0], offset, length, left);
    if (channelCount > 1) toInt16(input[1], offset, length, right);

    push(
      channelCount > 1
        ? encoder.encodeBuffer(left, right)
        : encoder.encodeBuffer(left),
    );

    if (onProgress && (offset / SAMPLES_PER_FRAME) % 64 === 0) {
      onProgress(offset / frames);
    }
  }

  push(encoder.flush());
  onProgress?.(1);

  const out = new Uint8Array(total);
  let at = 0;
  for (const block of blocks) {
    out.set(block, at);
    at += block.length;
  }
  return out;
}
