import { describe, expect, it } from 'vitest';
import { Biquad } from './biquad';
import { SAMPLE_RATE } from './constants';
import { rms, sine } from './testing';

const toDb = (x: number) => 20 * Math.log10(x);

describe('Biquad.highPass', () => {
  it('is 3 dB down at the corner frequency', () => {
    const filter = Biquad.highPass(SAMPLE_RATE, 100);
    expect(toDb(filter.magnitudeAt(SAMPLE_RATE, 100))).toBeCloseTo(-3.01, 1);
  });

  it('passes well above the corner and rejects well below it', () => {
    const filter = Biquad.highPass(SAMPLE_RATE, 100);
    expect(toDb(filter.magnitudeAt(SAMPLE_RATE, 2000))).toBeCloseTo(0, 1);
    // Second-order roll-off is 12 dB per octave, so three octaves down is ~36 dB.
    expect(toDb(filter.magnitudeAt(SAMPLE_RATE, 12.5))).toBeLessThan(-30);
  });

  it('removes a DC offset from a real buffer', () => {
    const buf = new Float32Array(SAMPLE_RATE);
    buf.fill(0.5);
    Biquad.highPass(SAMPLE_RATE, 80).processInPlace(buf);
    const tail = buf.subarray(SAMPLE_RATE - 1000);
    expect(Math.abs(rms(tail))).toBeLessThan(0.001);
  });

  it('attenuates rumble while leaving speech-band content alone', () => {
    const rumble = sine(1, 35, 0.5);
    const speech = sine(1, 1000, 0.5);
    const filterA = Biquad.highPass(SAMPLE_RATE, 85);
    const filterB = Biquad.highPass(SAMPLE_RATE, 85);
    filterA.processInPlace(rumble);
    filterB.processInPlace(speech);
    expect(toDb(rms(rumble, 4800) / 0.3536)).toBeLessThan(-12);
    expect(toDb(rms(speech, 4800) / 0.3536)).toBeCloseTo(0, 1);
  });
});

describe('Biquad.peaking', () => {
  it('delivers its nominal gain at the centre frequency', () => {
    for (const gain of [-6, -3, 3, 6, 12]) {
      const filter = Biquad.peaking(SAMPLE_RATE, 3000, 0.9, gain);
      expect(toDb(filter.magnitudeAt(SAMPLE_RATE, 3000))).toBeCloseTo(gain, 1);
    }
  });

  it('is unity far from the centre frequency', () => {
    const filter = Biquad.peaking(SAMPLE_RATE, 3000, 0.9, 6);
    expect(toDb(filter.magnitudeAt(SAMPLE_RATE, 50))).toBeCloseTo(0, 0);
    expect(toDb(filter.magnitudeAt(SAMPLE_RATE, 20000))).toBeCloseTo(0, 0);
  });

  it('actually boosts a tone at the centre by the stated amount', () => {
    const tone = sine(1, 3000, 0.2);
    const reference = rms(tone, 4800);
    Biquad.peaking(SAMPLE_RATE, 3000, 0.9, 6).processInPlace(tone);
    expect(toDb(rms(tone, 4800) / reference)).toBeCloseTo(6, 0);
  });
});

describe('Biquad.highShelf', () => {
  it('reaches its nominal gain well above the corner', () => {
    const filter = Biquad.highShelf(SAMPLE_RATE, 4000, 6);
    expect(toDb(filter.magnitudeAt(SAMPLE_RATE, 16000))).toBeCloseTo(6, 0);
    expect(toDb(filter.magnitudeAt(SAMPLE_RATE, 200))).toBeCloseTo(0, 0);
  });
});

describe('Biquad state', () => {
  it('produces the same output in chunks as in one pass', () => {
    const whole = sine(0.5, 440, 0.4);
    const chunked = Float32Array.from(whole);
    Biquad.highPass(SAMPLE_RATE, 120).processInPlace(whole);

    const filter = Biquad.highPass(SAMPLE_RATE, 120);
    const size = 1000;
    for (let at = 0; at < chunked.length; at += size) {
      filter.processInPlace(chunked.subarray(at, Math.min(at + size, chunked.length)));
    }
    for (let i = 0; i < whole.length; i += 97) {
      expect(chunked[i]).toBeCloseTo(whole[i], 6);
    }
  });

  it('reset returns it to a fresh state', () => {
    const filter = Biquad.highPass(SAMPLE_RATE, 120);
    const first = sine(0.1, 440, 0.4);
    filter.processInPlace(first);
    filter.reset();

    const again = sine(0.1, 440, 0.4);
    filter.processInPlace(again);
    const fresh = sine(0.1, 440, 0.4);
    Biquad.highPass(SAMPLE_RATE, 120).processInPlace(fresh);
    expect(Array.from(again.subarray(0, 50))).toEqual(Array.from(fresh.subarray(0, 50)));
  });
});

describe('Biquad.lowShelf', () => {
  const toDb2 = (x: number) => 20 * Math.log10(x);

  it('reaches its nominal gain well below the corner', () => {
    for (const gain of [-12, -6, 6]) {
      const filter = Biquad.lowShelf(SAMPLE_RATE, 130, gain);
      expect(toDb2(filter.magnitudeAt(SAMPLE_RATE, 20))).toBeCloseTo(gain, 0);
    }
  });

  it('is unity well above the corner, so it does not touch the voice', () => {
    const filter = Biquad.lowShelf(SAMPLE_RATE, 130, -10);
    expect(toDb2(filter.magnitudeAt(SAMPLE_RATE, 1000))).toBeCloseTo(0, 1);
    expect(toDb2(filter.magnitudeAt(SAMPLE_RATE, 3000))).toBeCloseTo(0, 1);
  });

  it('sits at half the gain on the corner itself', () => {
    const filter = Biquad.lowShelf(SAMPLE_RATE, 130, -12);
    expect(toDb2(filter.magnitudeAt(SAMPLE_RATE, 130))).toBeCloseTo(-6, 0);
  });

  it('actually cuts a real low tone while leaving a mid tone alone', () => {
    const low = sine(1, 60, 0.3);
    const mid = sine(1, 1000, 0.3);
    const before = rms(low, 4800);
    Biquad.lowShelf(SAMPLE_RATE, 130, -12).processInPlace(low);
    Biquad.lowShelf(SAMPLE_RATE, 130, -12).processInPlace(mid);
    expect(toDb2(rms(low, 4800) / before)).toBeLessThan(-9);
    expect(toDb2(rms(mid, 4800) / before)).toBeCloseTo(0, 1);
  });

  it('differs from the warmth bell: a shelf keeps cutting below its corner', () => {
    // The bell returns to unity below its centre; the shelf does not. This
    // is precisely why a bell at 220 Hz is not a bass control.
    const bell = Biquad.peaking(SAMPLE_RATE, 220, 0.8, -10);
    const shelf = Biquad.lowShelf(SAMPLE_RATE, 130, -10);
    expect(toDb2(bell.magnitudeAt(SAMPLE_RATE, 40))).toBeGreaterThan(-2);
    expect(toDb2(shelf.magnitudeAt(SAMPLE_RATE, 40))).toBeLessThan(-9);
  });
});
