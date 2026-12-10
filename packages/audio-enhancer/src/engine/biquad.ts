/**
 * Direct-form-I biquad. Only the high-pass is needed here: rnnoise leaves
 * sub-80 Hz rumble and DC offset largely untouched because its lowest band
 * carries real speech energy, so the slider's "rumble" stage is separate.
 */
export class Biquad {
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  private readonly b0: number;
  private readonly b1: number;
  private readonly b2: number;
  private readonly a1: number;
  private readonly a2: number;

  private constructor(
    b0: number,
    b1: number,
    b2: number,
    a1: number,
    a2: number,
  ) {
    this.b0 = b0;
    this.b1 = b1;
    this.b2 = b2;
    this.a1 = a1;
    this.a2 = a2;
  }

  /** RBJ cookbook high-pass. `q` of 0.707 is Butterworth (maximally flat). */
  static highPass(sampleRate: number, freq: number, q = Math.SQRT1_2): Biquad {
    const w0 = (2 * Math.PI * freq) / sampleRate;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    return new Biquad(
      ((1 + cos) / 2) / a0,
      (-(1 + cos)) / a0,
      ((1 + cos) / 2) / a0,
      (-2 * cos) / a0,
      (1 - alpha) / a0,
    );
  }

  /** RBJ cookbook low-pass, the mirror of highPass. */
  static lowPass(sampleRate: number, freq: number, q = Math.SQRT1_2): Biquad {
    const w0 = (2 * Math.PI * freq) / sampleRate;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    return new Biquad(
      ((1 - cos) / 2) / a0,
      (1 - cos) / a0,
      ((1 - cos) / 2) / a0,
      (-2 * cos) / a0,
      (1 - alpha) / a0,
    );
  }

  /**
   * Cascade of biquads forming a Butterworth low-pass of the given order.
   *
   * A single biquad rolls off at only 12 dB/octave, which is not enough to
   * keep content above the new Nyquist out of the band when decimating.
   * Each stage takes its own Q from the Butterworth pole positions; using
   * 0.707 for every stage would give a droopy, non-flat passband instead.
   */
  static butterworthLowPass(
    sampleRate: number,
    freq: number,
    order: number,
  ): Biquad[] {
    if (order % 2 !== 0 || order < 2) {
      throw new Error('Butterworth cascade needs an even order of at least 2');
    }
    const stages = order / 2;
    return Array.from({ length: stages }, (_, k) => {
      // Pole angles are evenly spaced around the unit circle's left half.
      const theta = (Math.PI * (2 * k + 1)) / (2 * order);
      return Biquad.lowPass(sampleRate, freq, 1 / (2 * Math.sin(theta)));
    });
  }

  /**
   * Cascade forming a Butterworth high-pass of the given order.
   *
   * A single biquad is only 12 dB/octave, which leaves plenty of room boom
   * and proximity bass alive an octave below the corner — and that survivor
   * then receives the full makeup gain. 24 dB/octave removes it properly
   * without having to push the corner up into the voice.
   */
  static butterworthHighPass(
    sampleRate: number,
    freq: number,
    order: number,
  ): Biquad[] {
    if (order % 2 !== 0 || order < 2) {
      throw new Error('Butterworth cascade needs an even order of at least 2');
    }
    const stages = order / 2;
    return Array.from({ length: stages }, (_, k) => {
      const theta = (Math.PI * (2 * k + 1)) / (2 * order);
      return Biquad.highPass(sampleRate, freq, 1 / (2 * Math.sin(theta)));
    });
  }

  /** RBJ cookbook peaking EQ. `gainDb` boosts or cuts around `freq`. */
  static peaking(sampleRate: number, freq: number, q: number, gainDb: number): Biquad {
    const A = 10 ** (gainDb / 40);
    const w0 = (2 * Math.PI * freq) / sampleRate;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha / A;
    return new Biquad(
      (1 + alpha * A) / a0,
      (-2 * cos) / a0,
      (1 - alpha * A) / a0,
      (-2 * cos) / a0,
      (1 - alpha / A) / a0,
    );
  }

  /**
   * RBJ cookbook low shelf. Lifts or drops everything below `freq`.
   *
   * This is what people mean by "bass": a tilt of the whole bottom end,
   * unlike the peaking bell at 220 Hz, which only touches low-mid body, and
   * unlike the high-pass, which removes rather than shapes.
   */
  static lowShelf(sampleRate: number, freq: number, gainDb: number, slope = 1): Biquad {
    const A = 10 ** (gainDb / 40);
    const w0 = (2 * Math.PI * freq) / sampleRate;
    const cos = Math.cos(w0);
    const alpha =
      (Math.sin(w0) / 2) * Math.sqrt((A + 1 / A) * (1 / slope - 1) + 2);
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    const a0 = A + 1 + (A - 1) * cos + twoSqrtAAlpha;
    return new Biquad(
      (A * (A + 1 - (A - 1) * cos + twoSqrtAAlpha)) / a0,
      (2 * A * (A - 1 - (A + 1) * cos)) / a0,
      (A * (A + 1 - (A - 1) * cos - twoSqrtAAlpha)) / a0,
      (-2 * (A - 1 + (A + 1) * cos)) / a0,
      (A + 1 + (A - 1) * cos - twoSqrtAAlpha) / a0,
    );
  }

  /** RBJ cookbook high shelf. `slope` of 1 is the maximally steep non-peaking case. */
  static highShelf(sampleRate: number, freq: number, gainDb: number, slope = 1): Biquad {
    const A = 10 ** (gainDb / 40);
    const w0 = (2 * Math.PI * freq) / sampleRate;
    const cos = Math.cos(w0);
    const alpha =
      (Math.sin(w0) / 2) * Math.sqrt((A + 1 / A) * (1 / slope - 1) + 2);
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    const a0 = A + 1 - (A - 1) * cos + twoSqrtAAlpha;
    return new Biquad(
      (A * (A + 1 + (A - 1) * cos + twoSqrtAAlpha)) / a0,
      (-2 * A * (A - 1 + (A + 1) * cos)) / a0,
      (A * (A + 1 + (A - 1) * cos - twoSqrtAAlpha)) / a0,
      (2 * (A - 1 - (A + 1) * cos)) / a0,
      (A + 1 - (A - 1) * cos - twoSqrtAAlpha) / a0,
    );
  }

  /** Frequency response magnitude at `freq`, linear. Used to verify curves. */
  magnitudeAt(sampleRate: number, freq: number): number {
    const w = (2 * Math.PI * freq) / sampleRate;
    const cos1 = Math.cos(w);
    const sin1 = Math.sin(w);
    const cos2 = Math.cos(2 * w);
    const sin2 = Math.sin(2 * w);
    const numRe = this.b0 + this.b1 * cos1 + this.b2 * cos2;
    const numIm = -(this.b1 * sin1 + this.b2 * sin2);
    const denRe = 1 + this.a1 * cos1 + this.a2 * cos2;
    const denIm = -(this.a1 * sin1 + this.a2 * sin2);
    return (
      Math.hypot(numRe, numIm) / Math.max(Math.hypot(denRe, denIm), 1e-12)
    );
  }

  processInPlace(buf: Float32Array): void {
    let { x1, x2, y1, y2 } = this;
    const { b0, b1, b2, a1, a2 } = this;
    for (let i = 0; i < buf.length; i++) {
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

  reset(): void {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
}
