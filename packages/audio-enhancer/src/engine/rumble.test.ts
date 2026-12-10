import { describe, expect, it } from 'vitest';
import { SAMPLE_RATE } from './constants';
import {
  RUMBLE_MAX_HZ,
  lowEndTilt,
  suggestRumbleFilter,
} from './rumble';

/** A sine at `hz`, `seconds` long, at the given amplitude. */
function tone(hz: number, amplitude: number, seconds = 2): Float32Array {
  const x = new Float32Array(Math.round(seconds * SAMPLE_RATE));
  for (let i = 0; i < x.length; i++) {
    x[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE);
  }
  return x;
}

function mix(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts[0].length);
  for (const p of parts) for (let i = 0; i < out.length; i++) out[i] += p[i];
  return out;
}

describe('lowEndTilt', () => {
  it('is positive when the low end dominates the speech band', () => {
    // 70 Hz twenty times the amplitude of 1 kHz: roughly +26 dB of tilt.
    const x = mix(tone(70, 0.4), tone(1000, 0.02));
    expect(lowEndTilt([x], SAMPLE_RATE)).toBeGreaterThan(15);
  });

  it('is negative for an ordinary speech-band recording', () => {
    const x = mix(tone(70, 0.01), tone(1000, 0.3));
    expect(lowEndTilt([x], SAMPLE_RATE)).toBeLessThan(0);
  });

  it('is finite and neutral for silence rather than -Infinity', () => {
    expect(lowEndTilt([new Float32Array(SAMPLE_RATE)], SAMPLE_RATE)).toBe(0);
  });

  it('handles an empty input', () => {
    expect(lowEndTilt([], SAMPLE_RATE)).toBe(0);
    expect(lowEndTilt([new Float32Array(0)], SAMPLE_RATE)).toBe(0);
  });
});

describe('suggestRumbleFilter', () => {
  it('leaves an ordinary recording on the preset default', () => {
    const s = suggestRumbleFilter(-3, 85);
    expect(s.applies).toBe(false);
    expect(s.highPassHz).toBe(85);
  });

  it('never lowers the corner a preset already asked for', () => {
    expect(suggestRumbleFilter(-20, 95).highPassHz).toBe(95);
    expect(suggestRumbleFilter(1, 200).highPassHz).toBeGreaterThanOrEqual(200);
  });

  it('ramps rather than stepping, so near-identical files stay near-identical', () => {
    const a = suggestRumbleFilter(4, 85).highPassHz;
    const b = suggestRumbleFilter(5, 85).highPassHz;
    expect(b).toBeGreaterThan(a);
    expect(b - a).toBeLessThan(30);
  });

  it('reaches the ceiling for heavy rumble and stops there', () => {
    expect(suggestRumbleFilter(12, 85).highPassHz).toBe(RUMBLE_MAX_HZ);
    expect(suggestRumbleFilter(40, 85).highPassHz).toBe(RUMBLE_MAX_HZ);
  });

  it('only reaches for the steep slope once the tilt is clearly bad', () => {
    expect(suggestRumbleFilter(1, 85).highPassOrder).toBe(4);
    expect(suggestRumbleFilter(10, 85).highPassOrder).toBe(8);
  });

  it('picks the corner measured to work on the traffic recording', () => {
    // The real file came out at +10.4 dB of tilt.
    const s = suggestRumbleFilter(10.4, 85);
    expect(s.applies).toBe(true);
    expect(s.highPassHz).toBeGreaterThanOrEqual(220);
    expect(s.highPassOrder).toBe(8);
  });
});
