import { describe, expect, it } from 'vitest';
import { Biquad } from './biquad';
import { SAMPLE_RATE } from './constants';
import {
  PROFILE_MAX_FRAMES,
  PROFILE_N_FFT,
  STRENGTH_QUIET_DBFS,
  describeNoise,
  estimateNoiseProfile,
  suggestStrength,
} from './noiseprofile';

const SECONDS = 8;
const N = SAMPLE_RATE * SECONDS;

/** Deterministic, because a calibrated threshold tested against Math.random
 *  is a test that fails one run in fifty for no reason. */
function noise(seed = 1): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x3fffffff - 1;
  };
}

function build(fn: (i: number) => number, length = N): Float32Array {
  const x = new Float32Array(length);
  for (let i = 0; i < length; i++) x[i] = fn(i);
  return x;
}

function buildNoise(seed: number, amplitude: number, length = N): Float32Array {
  const rnd = noise(seed);
  return build(() => rnd() * amplitude, length);
}

/** Speech-like: bursts of harmonic tone separated by gaps. */
function speech(amplitude = 0.3): Float32Array {
  const f0 = 110;
  return build((i) => {
    const t = i / SAMPLE_RATE;
    // 600 ms on, 400 ms off.
    if (t % 1 > 0.6) return 0;
    let v = 0;
    for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h;
    return v * amplitude * 0.4;
  });
}

function mix(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(a.length);
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.max(-0.99, Math.min(0.99, a[i] + b[i]));
  }
  return out;
}

const profileOf = (x: Float32Array) => {
  const p = estimateNoiseProfile([x], SAMPLE_RATE);
  if (!p) throw new Error('expected a profile');
  return p;
};
const report = (x: Float32Array) => describeNoise(profileOf(x));

describe('estimateNoiseProfile', () => {
  it('refuses audio too short to take a quantile over', () => {
    expect(estimateNoiseProfile([new Float32Array(1000)], SAMPLE_RATE)).toBeNull();
    expect(estimateNoiseProfile([], SAMPLE_RATE)).toBeNull();
  });

  it('bounds its own cost on a long file', () => {
    const p = profileOf(build(noise(3), SAMPLE_RATE * 120));
    expect(p.frames).toBeLessThanOrEqual(PROFILE_MAX_FRAMES);
    expect(p.magnitude).toHaveLength(PROFILE_N_FFT / 2 + 1);
  });

  it('tracks the level of the noise it is given', () => {
    const quiet = report(buildNoise(41, 0.002));
    const loud = report(buildNoise(43, 0.02));
    // Twenty times the amplitude is 20 dB, and the estimate has to follow it
    // rather than merely be larger.
    expect(loud.levelDb - quiet.levelDb).toBeGreaterThan(18);
    expect(loud.levelDb - quiet.levelDb).toBeLessThan(22);
  });

  it('locates a tone to better than a bin width', () => {
    // 333 Hz: inside the range tones are searched for, and not a harmonic of
    // either mains frequency, so it must come back located but not as hum.
    const r = report(
      build((i) => 0.05 * Math.sin((2 * Math.PI * 333 * i) / SAMPLE_RATE)),
    );
    // Bins are 5.9 Hz apart, so this can only pass through interpolation.
    expect(r.humPeakHz).not.toBeNull();
    expect(Math.abs((r.humPeakHz ?? 0) - 333)).toBeLessThan(2);
    expect(r.humHz).toBeNull();
  });

  it('finds noise underneath continuous speech, where a gap measure cannot', () => {
    // Continuous, but not *steady*: the pitch and level move, as a real voice
    // does. A perfectly steady drone is stationary by every definition this
    // module uses and would correctly be reported as the background itself.
    const continuous = build((i) => {
      const t = i / SAMPLE_RATE;
      const f0 = 110 * (1 + 0.25 * Math.sin(2 * Math.PI * 1.7 * t));
      const level = 0.12 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 2.3 * t));
      let v = 0;
      for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h;
      return v * level;
    });
    const quiet = report(continuous);
    const noisy = report(mix(continuous, buildNoise(5, 0.02)));
    // Not one silent frame in either signal, so this can only have come from
    // the floor of each bin's distribution over time.
    expect(noisy.levelDb).toBeGreaterThan(quiet.levelDb + 6);
  });

  it('reports a steady bin as steady and a bursting one as not', () => {
    const steady = profileOf(build((i) => 0.05 * Math.sin((2 * Math.PI * 1000 * i) / SAMPLE_RATE)));
    const bursting = profileOf(speech(0.5));
    const binOf = (hz: number) => Math.round(hz / (SAMPLE_RATE / PROFILE_N_FFT));
    expect(steady.spreadDb[binOf(1000)]).toBeLessThan(6);
    expect(bursting.spreadDb[binOf(110)]).toBeGreaterThan(20);
  });
});

describe('describeNoise', () => {
  it('calls near-silence quiet', () => {
    const rnd = noise(9);
    const r = report(build(() => rnd() * 0.00002));
    expect(r.kind).toBe('quiet');
    expect(r.severity).toBe('none');
  });

  it('names a 50 Hz mains hum by its fundamental', () => {
    const rnd = noise(11);
    const hum = build((i) => {
      const t = i / SAMPLE_RATE;
      return (
        0.02 * Math.sin(2 * Math.PI * 50 * t) +
        0.01 * Math.sin(2 * Math.PI * 150 * t) +
        rnd() * 0.0005
      );
    });
    const r = report(mix(speech(), hum));
    expect(r.kind).toBe('hum');
    expect(r.humHz).toBe(50);
  });

  it('names a 60 Hz hum by its fundamental even when a harmonic is louder', () => {
    const rnd = noise(13);
    const hum = build((i) => {
      const t = i / SAMPLE_RATE;
      return (
        0.006 * Math.sin(2 * Math.PI * 60 * t) +
        0.02 * Math.sin(2 * Math.PI * 180 * t) +
        rnd() * 0.0005
      );
    });
    const r = report(mix(speech(), hum));
    expect(r.kind).toBe('hum');
    expect(r.humHz).toBe(60);
  });

  it('does not mistake a voice pitch for mains hum', () => {
    // A 100 Hz male fundamental sits right on the second harmonic of 50 Hz
    // and has harmonics of its own, so only its instability tells them apart.
    const voice = build((i) => {
      const t = i / SAMPLE_RATE;
      if (t % 1 > 0.6) return 0;
      let v = 0;
      for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * 100 * h * t) / h;
      return v * 0.25;
    });
    expect(report(voice).kind).not.toBe('hum');
  });

  it('calls low-frequency noise rumble', () => {
    const rnd = noise(17);
    let a = 0;
    let b = 0;
    const rumble = build(() => {
      a += 0.004 * (rnd() - a);
      b += 0.004 * (a - b);
      return b * 1.5;
    });
    const r = report(mix(speech(), rumble));
    expect(r.kind).toBe('rumble');
    expect(r.lowTiltDb).toBeGreaterThan(8);
  });

  it('calls high-frequency noise hiss', () => {
    const rnd = noise(19);
    let prev = 0;
    const hiss = build(() => {
      const v = rnd();
      const out = v - prev;
      prev = v;
      return out * 0.02;
    });
    // The speech is high-passed so its own low end cannot outweigh the hiss.
    const base = speech(0.6);
    for (const stage of Biquad.butterworthHighPass(SAMPLE_RATE, 200, 4)) {
      stage.processInPlace(base);
    }
    const r = report(mix(base, hiss));
    expect(r.kind).toBe('hiss');
    expect(r.highTiltDb).toBeGreaterThan(8);
  });

  it('calls flat noise broadband rather than picking an end', () => {
    const rnd = noise(23);
    const r = report(mix(speech(), build(() => rnd() * 0.02)));
    expect(r.kind).toBe('broadband');
  });

  it('refuses to pick a side when both ends are raised', () => {
    const rnd = noise(29);
    let a = 0;
    let prev = 0;
    const both = build(() => {
      const v = rnd();
      a += 0.004 * (v - a);
      const h = v - prev;
      prev = v;
      return a * 0.12 + h * 0.03;
    });
    const r = report(mix(speech(), both));
    expect(r.lowTiltDb).toBeGreaterThan(8);
    expect(r.highTiltDb).toBeGreaterThan(8);
    expect(r.kind).toBe('broadband');
  });

  it('scales severity with the measured level', () => {
    const rnd = noise(31);
    const at = (amplitude: number) =>
      report(mix(speech(), build(() => rnd() * amplitude))).severity;
    expect(at(0.08)).toBe('loud');
    expect(at(0.0000001)).toBe('none');
  });

  it('puts the loud traffic case well above the quiet-room case', () => {
    const rnd = noise(37);
    let a = 0;
    let b = 0;
    const heavy = build(() => {
      a += 0.004 * (rnd() - a);
      b += 0.004 * (a - b);
      return b * 3;
    });
    const loud = report(mix(speech(), heavy));
    const light = report(speech());
    expect(loud.levelDb).toBeGreaterThan(light.levelDb + 12);
  });
});

describe('suggestStrength', () => {
  const at = (levelDb: number) =>
    suggestStrength({ levelDb } as never, 0.9);

  it('leaves a quiet background on the preset blend', () => {
    expect(at(-70)).toBe(0.9);
    expect(at(STRENGTH_QUIET_DBFS)).toBe(0.9);
  });

  it('gives up the untouched tenth when the noise is louder than the voice', () => {
    // The traffic recording measured -13.4 dBFS.
    expect(at(-13.4)).toBe(1);
  });

  it('ramps rather than stepping', () => {
    const a = at(-45);
    const b = at(-40);
    expect(b).toBeGreaterThan(a);
    expect(a).toBeGreaterThan(0.9);
    expect(b).toBeLessThan(1);
  });

  it('never drops below what the preset asked for', () => {
    expect(suggestStrength({ levelDb: -13 } as never, 1)).toBe(1);
    expect(suggestStrength({ levelDb: -70 } as never, 1)).toBe(1);
    expect(suggestStrength({ levelDb: -30 } as never, 0.5)).toBeGreaterThanOrEqual(0.5);
  });

  it('never exceeds full strength', () => {
    expect(at(0)).toBe(1);
    expect(at(40)).toBe(1);
  });

  it('survives a silent file reporting -Infinity', () => {
    expect(at(-Infinity)).toBe(0.9);
  });
});
