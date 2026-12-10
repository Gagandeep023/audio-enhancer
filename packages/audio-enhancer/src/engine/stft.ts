import { FFT, hannWindow } from './fft';

/**
 * Linear magnitude spectrogram, matching the exact torch.stft call that the
 * OpenVoice converter was exported against:
 *
 *   torch.stft(wav, 1024, 256, 1024, window=hann_window(1024),
 *              center=False, return_complex=True)
 *   magnitude = sqrt(real^2 + imag^2 + 1e-9)
 *
 * Every one of those arguments matters. `center=False` means no padding, so
 * the first frame starts at sample 0 rather than -512; torch's Hann is
 * periodic, not symmetric; and the 1e-9 inside the square root is not
 * cosmetic, because the model saw it during training.
 */

export const SPEC_N_FFT = 1024;
export const SPEC_HOP = 256;
/** Real input of length n_fft gives n_fft/2 + 1 unique bins. */
export const SPEC_BINS = SPEC_N_FFT / 2 + 1;
/** Added inside the square root, exactly as the reference does. */
const MAGNITUDE_EPSILON = 1e-9;

export interface Spectrogram {
  /** Row-major [bins][frames], flattened — the layout ONNX wants. */
  data: Float32Array;
  bins: number;
  frames: number;
}

export function spectrogramFrames(length: number, nFft = SPEC_N_FFT, hop = SPEC_HOP): number {
  return length < nFft ? 0 : Math.floor((length - nFft) / hop) + 1;
}

/**
 * Computes the magnitude spectrogram of a mono signal.
 *
 * Output is laid out bin-major, because the converter takes [1, bins,
 * frames]; building it frame-major and transposing afterwards doubles the
 * allocation for no benefit.
 */
export function spectrogram(
  samples: Float32Array,
  nFft = SPEC_N_FFT,
  hop = SPEC_HOP,
): Spectrogram {
  const bins = nFft / 2 + 1;
  const frames = spectrogramFrames(samples.length, nFft, hop);
  const data = new Float32Array(bins * frames);
  if (frames === 0) return { data, bins, frames };

  const fft = new FFT(nFft);
  const window = hannWindow(nFft);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);

  for (let frame = 0; frame < frames; frame++) {
    const offset = frame * hop;
    for (let i = 0; i < nFft; i++) {
      re[i] = samples[offset + i] * window[i];
      im[i] = 0;
    }
    fft.transform(re, im);

    for (let bin = 0; bin < bins; bin++) {
      const real = re[bin];
      const imag = im[bin];
      data[bin * frames + frame] = Math.sqrt(
        real * real + imag * imag + MAGNITUDE_EPSILON,
      );
    }
  }

  return { data, bins, frames };
}
