import { describe, expect, it } from 'vitest';
import { SAMPLE_RATE } from './constants';
import { encodeMp3 } from './mp3';
import { sine, voiceLike } from './testing';

/** Offset of the first MPEG frame sync word, skipping any ID3 tag. */
function findFrameSync(data: Uint8Array): number {
  for (let i = 0; i + 1 < data.length; i++) {
    if (data[i] === 0xff && (data[i + 1] & 0xe0) === 0xe0) return i;
  }
  return -1;
}

describe('encodeMp3', () => {
  it('produces a stream starting with an MPEG frame sync', () => {
    const data = encodeMp3([voiceLike(1)], SAMPLE_RATE);
    expect(data.length).toBeGreaterThan(1000);
    expect(findFrameSync(data)).toBeGreaterThanOrEqual(0);
  });

  it('encodes stereo as well as mono', () => {
    const mono = encodeMp3([voiceLike(1)], SAMPLE_RATE, 128);
    const stereo = encodeMp3([voiceLike(1), voiceLike(1)], SAMPLE_RATE, 128);
    expect(findFrameSync(stereo)).toBeGreaterThanOrEqual(0);
    // Both are capped by the bit rate, so they land in the same ballpark.
    expect(stereo.length).toBeGreaterThan(mono.length * 0.5);
  });

  it('scales roughly with the bit rate', () => {
    const low = encodeMp3([voiceLike(2)], SAMPLE_RATE, 96);
    const high = encodeMp3([voiceLike(2)], SAMPLE_RATE, 320);
    expect(high.length).toBeGreaterThan(low.length * 2);
  });

  it('lands near the expected size for its bit rate', () => {
    const seconds = 2;
    const bitrate = 128;
    const data = encodeMp3([voiceLike(seconds)], SAMPLE_RATE, bitrate);
    const expected = (bitrate * 1000 * seconds) / 8;
    expect(data.length).toBeGreaterThan(expected * 0.8);
    expect(data.length).toBeLessThan(expected * 1.2);
  });

  it('downmixes more than two channels instead of failing', () => {
    const channels = [voiceLike(1), voiceLike(1), sine(1, 440, 0.2), sine(1, 880, 0.2)];
    expect(findFrameSync(encodeMp3(channels, SAMPLE_RATE))).toBeGreaterThanOrEqual(0);
  });

  it('handles a length that is not a whole number of granules', () => {
    const odd = voiceLike(1).subarray(0, 48000 - 137);
    expect(encodeMp3([odd], SAMPLE_RATE).length).toBeGreaterThan(1000);
  });

  it('reports progress ending at 1', () => {
    const seen: number[] = [];
    encodeMp3([voiceLike(2)], SAMPLE_RATE, 128, (f) => seen.push(f));
    expect(seen.at(-1)).toBe(1);
  });

  it('rejects empty input', () => {
    expect(() => encodeMp3([], SAMPLE_RATE)).toThrow(/no channels/);
  });
});
