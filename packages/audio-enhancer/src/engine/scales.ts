/** Semitone offsets from the tonic, for the scales worth offering. */
export const SCALES = {
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  pentatonicMajor: [0, 2, 4, 7, 9],
  pentatonicMinor: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
} as const;

export type ScaleName = keyof typeof SCALES;

export const SCALE_LABELS: Record<ScaleName, string> = {
  chromatic: 'Chromatic (every note)',
  major: 'Major',
  minor: 'Natural minor',
  harmonicMinor: 'Harmonic minor',
  pentatonicMajor: 'Major pentatonic',
  pentatonicMinor: 'Minor pentatonic',
  blues: 'Blues',
  dorian: 'Dorian',
  mixolydian: 'Mixolydian',
};

export const KEYS = [
  'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B',
] as const;

export type KeyName = (typeof KEYS)[number];

/** MIDI pitch class of a key name. C = 0. */
export const keyToPitchClass = (key: KeyName): number => KEYS.indexOf(key);

/**
 * Snaps a MIDI note to the nearest degree of the scale.
 *
 * Works in continuous MIDI rather than integers so the caller keeps the
 * fractional distance, which is what the strength control interpolates
 * along. Returns the note, so 60.4 in C major comes back as 60.
 */
export function snapToScale(
  midi: number,
  key: KeyName,
  scale: ScaleName,
): number {
  const degrees = SCALES[scale];
  const tonic = keyToPitchClass(key);
  const octave = Math.floor((midi - tonic) / 12);
  const within = midi - tonic - octave * 12;

  let best: number = degrees[0];
  let bestDistance = Infinity;
  // Neighbouring octaves included: the closest note to 11.8 is the tonic of
  // the octave above, not the leading tone below it.
  for (const offset of [-12, 0, 12]) {
    for (const degree of degrees) {
      const candidate = degree + offset;
      const distance = Math.abs(within - candidate);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = candidate;
      }
    }
  }
  return tonic + octave * 12 + best;
}

/** Note name for a MIDI number, e.g. 69 -> "A4". */
export function midiToName(midi: number): string {
  const rounded = Math.round(midi);
  const octave = Math.floor(rounded / 12) - 1;
  return `${KEYS[((rounded % 12) + 12) % 12]}${octave}`;
}
