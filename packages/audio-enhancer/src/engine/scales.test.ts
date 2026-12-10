import { describe, expect, it } from 'vitest';
import { KEYS, SCALES, keyToPitchClass, midiToName, snapToScale } from './scales';

describe('snapToScale', () => {
  it('leaves a note that is already in the scale', () => {
    // C4 = 60, E4 = 64, G4 = 67 are all in C major.
    for (const midi of [60, 64, 67]) {
      expect(snapToScale(midi, 'C', 'major')).toBe(midi);
    }
  });

  it('pulls a sharp note down to the nearest degree', () => {
    // 60.4 is C4 a bit sharp.
    expect(snapToScale(60.4, 'C', 'major')).toBe(60);
    // 61 is C#, not in C major; nearest degrees are C (60) and D (62).
    expect(snapToScale(60.9, 'C', 'major')).toBe(60);
    expect(snapToScale(61.4, 'C', 'major')).toBe(62);
  });

  it('respects the key', () => {
    // F# is in D major but not in C major.
    expect(snapToScale(66, 'D', 'major')).toBe(66);
    expect(snapToScale(66, 'C', 'major')).not.toBe(66);
  });

  it('crosses the octave boundary to find the closest note', () => {
    // B3 sharp enough to be nearer C4 than B3 itself.
    expect(snapToScale(59.8, 'C', 'major')).toBe(60);
    // Just below the tonic, in a scale whose highest degree is far away.
    expect(snapToScale(71.9, 'C', 'pentatonicMajor')).toBe(72);
  });

  it('snaps to a semitone grid in chromatic', () => {
    expect(snapToScale(60.4, 'C', 'chromatic')).toBe(60);
    expect(snapToScale(60.6, 'C', 'chromatic')).toBe(61);
  });

  it('never moves a note more than half the widest scale step', () => {
    // Minor pentatonic has a 3-semitone gap, so worst case is 1.5.
    for (let midi = 48; midi <= 84; midi += 0.1) {
      const snapped = snapToScale(midi, 'A', 'pentatonicMinor');
      expect(Math.abs(snapped - midi)).toBeLessThanOrEqual(1.5001);
    }
  });

  it('only ever returns notes that belong to the scale', () => {
    for (const key of KEYS) {
      for (const scale of Object.keys(SCALES) as Array<keyof typeof SCALES>) {
        const degrees = new Set<number>(SCALES[scale]);
        for (let midi = 55; midi < 75; midi += 0.37) {
          const snapped = snapToScale(midi, key, scale);
          const pc = (((snapped - keyToPitchClass(key)) % 12) + 12) % 12;
          expect(degrees.has(pc)).toBe(true);
        }
      }
    }
  });
});

describe('midiToName', () => {
  it('names the reference pitch', () => {
    expect(midiToName(69)).toBe('A4');
    expect(midiToName(60)).toBe('C4');
    expect(midiToName(61)).toBe('C#4');
  });
});
