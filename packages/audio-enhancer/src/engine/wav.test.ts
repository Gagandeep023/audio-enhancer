import { describe, expect, it } from 'vitest';
import { decodeWav, encodeWav } from './wav';
import { SAMPLE_RATE } from './constants';
import { sine } from './testing';

const ascii = (view: DataView, at: number, length: number) =>
  Array.from({ length }, (_, i) => String.fromCharCode(view.getUint8(at + i))).join('');

describe('encodeWav', () => {
  it('writes a well-formed RIFF header', () => {
    const buffer = encodeWav([new Float32Array(100)], SAMPLE_RATE, 16);
    const view = new DataView(buffer);
    expect(ascii(view, 0, 4)).toBe('RIFF');
    expect(ascii(view, 8, 4)).toBe('WAVE');
    expect(ascii(view, 12, 4)).toBe('fmt ');
    expect(ascii(view, 36, 4)).toBe('data');
    expect(view.getUint32(4, true)).toBe(buffer.byteLength - 8);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(SAMPLE_RATE);
    expect(view.getUint32(28, true)).toBe(SAMPLE_RATE * 2); // byte rate
    expect(view.getUint16(32, true)).toBe(2); // block align
    expect(view.getUint32(40, true)).toBe(200); // data bytes
  });

  it('declares IEEE float for 32-bit output', () => {
    const view = new DataView(encodeWav([new Float32Array(10)], SAMPLE_RATE, 32));
    expect(view.getUint16(20, true)).toBe(3);
  });

  it('sizes the file correctly for each depth and channel count', () => {
    for (const depth of [16, 24, 32] as const) {
      for (const channels of [1, 2]) {
        const buffer = encodeWav(
          Array.from({ length: channels }, () => new Float32Array(480)),
          SAMPLE_RATE,
          depth,
        );
        expect(buffer.byteLength).toBe(44 + 480 * channels * (depth / 8));
      }
    }
  });

  it('interleaves channels', () => {
    const left = new Float32Array([1, 1, 1]);
    const right = new Float32Array([-1, -1, -1]);
    const view = new DataView(encodeWav([left, right], SAMPLE_RATE, 16));
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(-32768);
  });

  it('clamps out-of-range samples instead of wrapping', () => {
    const view = new DataView(
      encodeWav([new Float32Array([5, -5])], SAMPLE_RATE, 16),
    );
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(-32768);
  });

  it('rejects ragged or empty input', () => {
    expect(() => encodeWav([], SAMPLE_RATE)).toThrow(/no channels/);
    expect(() =>
      encodeWav([new Float32Array(10), new Float32Array(5)], SAMPLE_RATE),
    ).toThrow(/equal length/);
  });
});

describe('round trip', () => {
  it('survives 16-bit encoding within quantization error', () => {
    const original = sine(0.05, 1000, 0.8);
    const { channels, sampleRate } = decodeWav(
      encodeWav([original], SAMPLE_RATE, 16),
    );
    expect(sampleRate).toBe(SAMPLE_RATE);
    expect(channels[0].length).toBe(original.length);
    for (let i = 0; i < original.length; i++) {
      expect(channels[0][i]).toBeCloseTo(original[i], 4);
    }
  });

  it('is near-exact at 24 bits', () => {
    const original = sine(0.05, 1000, 0.8);
    const { channels } = decodeWav(encodeWav([original], SAMPLE_RATE, 24));
    for (let i = 0; i < original.length; i++) {
      expect(channels[0][i]).toBeCloseTo(original[i], 6);
    }
  });

  it('is exact at 32-bit float', () => {
    const original = sine(0.05, 1000, 0.8);
    const { channels } = decodeWav(encodeWav([original], SAMPLE_RATE, 32));
    expect(Array.from(channels[0])).toEqual(Array.from(original));
  });

  it('preserves stereo separation', () => {
    const left = sine(0.05, 440, 0.5);
    const right = sine(0.05, 880, 0.25);
    const { channels } = decodeWav(encodeWav([left, right], SAMPLE_RATE, 24));
    expect(channels).toHaveLength(2);
    for (let i = 0; i < left.length; i += 13) {
      expect(channels[0][i]).toBeCloseTo(left[i], 5);
      expect(channels[1][i]).toBeCloseTo(right[i], 5);
    }
  });
});

describe('decodeWav', () => {
  it('rejects data that is not a RIFF/WAVE file', () => {
    expect(() => decodeWav(new ArrayBuffer(4))).toThrow(/RIFF/);
    const notWave = new ArrayBuffer(16);
    const view = new DataView(notWave);
    for (const [i, c] of [...'RIFF'].entries()) view.setUint8(i, c.charCodeAt(0));
    expect(() => decodeWav(notWave)).toThrow(/RIFF/);
  });

  it('skips unknown chunks on the way to the data', () => {
    // Splice a LIST chunk between fmt and data, as encoders often do.
    const original = encodeWav([sine(0.01, 1000, 0.5)], SAMPLE_RATE, 16);
    const extraBody = 10; // odd-ish size exercises the pad byte too
    const out = new ArrayBuffer(original.byteLength + 8 + extraBody);
    const src = new Uint8Array(original);
    const dst = new Uint8Array(out);
    const view = new DataView(out);

    dst.set(src.subarray(0, 36), 0); // RIFF + fmt
    for (const [i, c] of [...'LIST'].entries()) view.setUint8(36 + i, c.charCodeAt(0));
    view.setUint32(40, extraBody, true);
    dst.set(src.subarray(36), 44 + extraBody); // data chunk onward
    view.setUint32(4, out.byteLength - 8, true);

    const { channels } = decodeWav(out);
    expect(channels[0].length).toBe(480);
  });

  it('reports a missing fmt chunk rather than returning garbage', () => {
    const buffer = new ArrayBuffer(12);
    const view = new DataView(buffer);
    for (const [i, c] of [...'RIFF'].entries()) view.setUint8(i, c.charCodeAt(0));
    for (const [i, c] of [...'WAVE'].entries()) view.setUint8(8 + i, c.charCodeAt(0));
    expect(() => decodeWav(buffer)).toThrow(/fmt or data/);
  });
});
