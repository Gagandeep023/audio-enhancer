/**
 * Iterative radix-2 Cooley-Tukey FFT.
 *
 * Hand-written rather than pulled in: the engine's whole point is having no
 * dependencies on the root entry, and a power-of-two complex FFT is about
 * sixty lines. Twiddle factors and the bit-reversal permutation are
 * precomputed per size, so transforming a thousand frames costs a thousand
 * butterflies and no trigonometry.
 */
export class FFT {
  readonly size: number;
  private readonly levels: number;
  private readonly cosTable: Float64Array;
  private readonly sinTable: Float64Array;
  private readonly reversal: Uint32Array;

  constructor(size: number) {
    if (size < 2 || (size & (size - 1)) !== 0) {
      throw new Error(`FFT size must be a power of two, got ${size}`);
    }
    this.size = size;
    this.levels = Math.log2(size) | 0;

    const half = size >> 1;
    this.cosTable = new Float64Array(half);
    this.sinTable = new Float64Array(half);
    for (let i = 0; i < half; i++) {
      this.cosTable[i] = Math.cos((2 * Math.PI * i) / size);
      this.sinTable[i] = Math.sin((2 * Math.PI * i) / size);
    }

    this.reversal = new Uint32Array(size);
    for (let i = 0; i < size; i++) {
      let reversed = 0;
      for (let bit = 0; bit < this.levels; bit++) {
        reversed = (reversed << 1) | ((i >>> bit) & 1);
      }
      this.reversal[i] = reversed;
    }
  }

  /**
   * In-place forward transform. `re` and `im` must both be `size` long;
   * for real input, pass an `im` of zeros.
   */
  transform(re: Float64Array, im: Float64Array): void {
    const n = this.size;
    if (re.length !== n || im.length !== n) {
      throw new Error(`buffers must be ${n} long`);
    }

    // Decimation in time needs the inputs in bit-reversed order first.
    for (let i = 0; i < n; i++) {
      const j = this.reversal[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }

    for (let span = 2; span <= n; span <<= 1) {
      const half = span >> 1;
      const step = n / span;
      for (let start = 0; start < n; start += span) {
        for (let k = 0, twiddle = 0; k < half; k++, twiddle += step) {
          const a = start + k;
          const b = a + half;
          const cos = this.cosTable[twiddle];
          // Negative sine: this is the forward transform.
          const sin = -this.sinTable[twiddle];
          const tre = re[b] * cos - im[b] * sin;
          const tim = re[b] * sin + im[b] * cos;
          re[b] = re[a] - tre;
          im[b] = im[a] - tim;
          re[a] += tre;
          im[a] += tim;
        }
      }
    }
  }
}

/** Periodic Hann window, matching torch.hann_window's default. */
export function hannWindow(size: number): Float64Array {
  const w = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  }
  return w;
}
