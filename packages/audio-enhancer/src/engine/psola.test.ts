import { describe, expect, it } from 'vitest';
import { SAMPLE_RATE } from './constants';
import { detectPitch, hzToSemitones } from './pitch';
import { shiftPitch } from './psola';
import { noise, rms, sine } from './testing';

function harmonic(seconds: number, f0: number, partials = 6, amp = 0.3) {
  const n = Math.round(seconds * SAMPLE_RATE);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let h = 1; h <= partials; h++) {
      v += Math.sin((2 * Math.PI * f0 * h * i) / SAMPLE_RATE) / h;
    }
    out[i] = v * amp;
  }
  return out;
}

/** Median pitch of the settled middle of a buffer. */
function measure(buf: Float32Array) {
  const hz = detectPitch(buf)
    .frames.filter((f) => f.at > SAMPLE_RATE * 0.2 && f.hz !== null)
    .map((f) => f.hz!)
    .sort((a, b) => a - b);
  return hz.length ? hz[hz.length >> 1] : null;
}

const shiftTo = (input: Float32Array, hz: number) =>
  shiftPitch(input, detectPitch(input), { targetHzAt: () => hz });

describe('shiftPitch', () => {
  it('keeps the original duration', () => {
    const input = harmonic(1, 150);
    expect(shiftTo(input, 200).length).toBe(input.length);
  });

  it('moves the pitch to the target', () => {
    const input = harmonic(1.5, 150);
    for (const target of [130, 170, 200]) {
      const found = measure(shiftTo(input, target));
      expect(found).not.toBeNull();
      // Within a quarter tone of the request.
      expect(Math.abs(hzToSemitones(target, found!))).toBeLessThan(0.5);
    }
  });

  it('shifts down as well as up', () => {
    const found = measure(shiftTo(harmonic(1.5, 220), 165));
    expect(Math.abs(hzToSemitones(165, found!))).toBeLessThan(0.5);
  });

  it('leaves the signal alone when the target equals the detection', () => {
    const input = harmonic(1, 150);
    const out = shiftPitch(input, detectPitch(input), { targetHzAt: () => null });
    // Resynthesis is not bit-exact, but the pitch and level must not move.
    expect(Math.abs(hzToSemitones(measure(input)!, measure(out)!))).toBeLessThan(0.2);
    expect(20 * Math.log10(rms(out, 9600) / rms(input, 9600))).toBeCloseTo(0, 0);
  });

  it('does not modulate the level while shifting', () => {
    // A changing overlap ratio pumps the loudness if the overlap-add is not
    // normalised, which is audible as breathing in time with the correction.
    const input = harmonic(1.5, 150);
    const out = shiftTo(input, 190);
    const a = rms(out, SAMPLE_RATE * 0.3, SAMPLE_RATE * 0.5);
    const b = rms(out, SAMPLE_RATE * 0.9, SAMPLE_RATE * 1.1);
    expect(20 * Math.log10(a / b)).toBeCloseTo(0, 0);
    expect(20 * Math.log10(rms(out, 9600) / rms(input, 9600))).toBeGreaterThan(-3);
  });

  it('respects the maximum shift', () => {
    const input = harmonic(1.5, 150);
    const out = shiftPitch(input, detectPitch(input), {
      targetHzAt: () => 600, // two octaves up, way past the cap
      maxShiftSemitones: 2,
    });
    const found = measure(out)!;
    // Capped at 2 semitones above 150 Hz, not anywhere near 600.
    expect(found).toBeLessThan(150 * 2 ** (3 / 12));
    expect(found).toBeGreaterThan(150);
  });

  it('passes unvoiced audio through rather than resynthesising it', () => {
    const input = noise(0.5, 0.2, 9);
    const out = shiftPitch(input, detectPitch(input), { targetHzAt: () => 200 });
    let same = 0;
    for (let i = 0; i < input.length; i++) if (out[i] === input[i]) same++;
    expect(same / input.length).toBeGreaterThan(0.8);
  });

  it('handles silence and very short input without throwing', () => {
    const silence = new Float32Array(SAMPLE_RATE / 2);
    expect(shiftPitch(silence, detectPitch(silence), { targetHzAt: () => 200 }).length)
      .toBe(silence.length);
    const tiny = new Float32Array(50);
    expect(shiftPitch(tiny, detectPitch(tiny), { targetHzAt: () => 200 }).length).toBe(50);
  });

  it('follows a target that changes over time', () => {
    const input = harmonic(2, 150);
    const half = input.length / 2;
    const out = shiftPitch(input, detectPitch(input), {
      targetHzAt: (sample) => (sample < half ? 150 : 200),
    });
    const early = detectPitch(out.slice(SAMPLE_RATE * 0.3, SAMPLE_RATE * 0.8));
    const late = detectPitch(out.slice(SAMPLE_RATE * 1.2, SAMPLE_RATE * 1.7));
    const med = (t: ReturnType<typeof detectPitch>) => {
      const hz = t.frames.filter((f) => f.hz).map((f) => f.hz!).sort((a, b) => a - b);
      return hz[hz.length >> 1];
    };
    expect(Math.abs(hzToSemitones(150, med(early)))).toBeLessThan(0.6);
    expect(Math.abs(hzToSemitones(200, med(late)))).toBeLessThan(0.6);
  });

  it('keeps a pure tone recognisable after shifting', () => {
    const out = shiftTo(sine(1.5, 200, 0.4), 260);
    expect(Math.abs(hzToSemitones(260, measure(out)!))).toBeLessThan(0.5);
  });
});
