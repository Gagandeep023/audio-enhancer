/** How the output level is set after denoising and enhancement. */
export type LevelMode =
  /** Leave the level alone. */
  | 'off'
  /** Scale so the loudest sample hits `targetPeak`. */
  | 'peak'
  /** Scale so perceived loudness hits `targetLufs`. */
  | 'loudness';

/**
 * Everything the user can change without re-running the neural net. One
 * flat object so it maps straight onto UI state.
 */
export interface RenderOptions {
  // --- denoise blend ---
  /** 0 = untouched original, 1 = fully denoised. */
  strength: number;
  /** High-pass corner in Hz for rumble and DC. 0 disables it. */
  highPassHz: number;
  /**
   * Order of the high-pass. 2 is 12 dB/octave, 4 is 24, 8 is 48. Four is the
   * default because two leaves room boom an octave below the corner largely
   * alive, and the makeup gain then amplifies it. Eight exists for traffic
   * and engine rumble, where the noise is 20 dB up on the voice and a
   * gentler slope cannot reach it without taking the voice with it.
   */
  highPassOrder: 2 | 4 | 8;
  /**
   * Downward expansion of the gaps between words, dB. Shortens an audible
   * reverb tail and buries residual noise. 0 disables it.
   */
  roomDb: number;

  // --- enhancement ---
  /**
   * Low-shelf gain, dB. Tilts everything below `bassHz`, which is what
   * people mean by bass. Distinct from `warmthDb`, a narrow bell on low-mid
   * body, and from `highPassHz`, which removes rather than shapes.
   */
  bassDb: number;
  /**
   * Corner of that shelf, Hz, and it has to be adjustable.
   *
   * A fixed corner is the wrong tool: boom lands wherever the room and the
   * microphone distance put it. Measured on a real phone recording in a
   * room, a shelf at 130 Hz moved the low-mid-to-consonant balance by 0.4 dB
   * even at -12 dB of cut, because that recording's boom was at 250-500 Hz,
   * above the corner entirely. The same cut at 400 Hz moved it by 6.3 dB.
   */
  bassHz: number;
  /** Presence boost around 3 kHz, dB. This is the "clear" half. */
  clarityDb: number;
  /** Low-mid body around 220 Hz, dB. Negative thins out boxy rooms. */
  warmthDb: number;
  /** Even out level so quiet passages come up. */
  compress: boolean;

  // --- output level ---
  levelMode: LevelMode;
  /** Target integrated loudness in LUFS when `levelMode` is 'loudness'. */
  targetLufs: number;
  /** Peak ceiling, linear, when `levelMode` is 'peak'. */
  targetPeak: number;
  /**
   * Ceiling on makeup gain, dB. Without it a near-silent recording gets
   * amplified into a wall of hiss instead of a usable voice.
   */
  maxGainDb: number;
  /** Brick-wall limiter after makeup gain. */
  limiter: boolean;
}

/** Result of the expensive RNNoise pass; cached and reused across renders. */
export interface RnnoisePass {
  /** Denoised channels, already realigned against the dry signal. */
  wet: Float32Array[];
  /** Per-frame speech probability, max across channels. */
  vad: Float32Array;
  sampleRate: number;
  frameSize: number;
}

export interface RenderResult {
  channels: Float32Array[];
  sampleRate: number;
  /**
   * Drop in RMS across the frames the VAD marked speech-free, measured
   * after the denoise blend and rumble filter but before any EQ or makeup
   * gain, so it reflects the denoiser alone. Null when the clip has no
   * speech-free frames to measure.
   */
  noiseReductionDb: number | null;
  /** Integrated loudness of the original, LUFS. Null if it is silent. */
  lufsBefore: number | null;
  /** Integrated loudness of the result, LUFS. */
  lufsAfter: number | null;
  /** Makeup gain actually applied, dB. */
  gainAppliedDb: number;
  /** Peak gain reduction from the compressor, dB. */
  compressorReductionDb: number;
  /** Peak gain reduction from the limiter, dB. */
  limiterReductionDb: number;
  /** Deepest attenuation the room control reached, dB. */
  roomReductionDb: number;
  /** Peak of the rendered signal, linear. */
  peak: number;
}

export const PRESET_NAMES = ['original', 'clean', 'voice', 'loud', 'broadcast'] as const;
export type PresetName = (typeof PRESET_NAMES)[number];

/**
 * Starting points rather than a closed set: every control stays live after
 * a preset is picked.
 */
export const PRESETS: Record<PresetName, RenderOptions> = {
  /** Bypass, for A/B reference. */
  original: {
    strength: 0,
    highPassHz: 0,
    // Bypass means bypass: order is irrelevant with the filter switched off.
    highPassOrder: 2,
    roomDb: 0,
    bassDb: 0,
    bassHz: 180,
    clarityDb: 0,
    warmthDb: 0,
    compress: false,
    levelMode: 'off',
    targetLufs: -16,
    targetPeak: 0.95,
    maxGainDb: 24,
    limiter: false,
  },
  /** Noise out, level and tone untouched. */
  clean: {
    strength: 0.9,
    highPassHz: 80,
    highPassOrder: 4,
    roomDb: 0,
    bassDb: 0,
    bassHz: 180,
    clarityDb: 0,
    warmthDb: 0,
    compress: false,
    levelMode: 'peak',
    targetLufs: -16,
    targetPeak: 0.95,
    maxGainDb: 24,
    limiter: true,
  },
  /** Default: quiet, dull speech turned into loud and clear speech. */
  voice: {
    strength: 0.9,
    highPassHz: 85,
    highPassOrder: 4,
    roomDb: 6,
    bassDb: 0,
    bassHz: 180,
    clarityDb: 3,
    warmthDb: 0,
    compress: true,
    levelMode: 'loudness',
    targetLufs: -16,
    targetPeak: 0.95,
    maxGainDb: 30,
    limiter: true,
  },
  /** Social-video loudness, pushed harder. */
  loud: {
    strength: 1,
    highPassHz: 95,
    highPassOrder: 4,
    roomDb: 9,
    bassDb: 0,
    bassHz: 180,
    clarityDb: 4.5,
    warmthDb: 0,
    compress: true,
    levelMode: 'loudness',
    targetLufs: -14,
    targetPeak: 0.95,
    maxGainDb: 36,
    limiter: true,
  },
  /** EBU R128 delivery target. */
  broadcast: {
    strength: 0.85,
    highPassHz: 80,
    highPassOrder: 4,
    roomDb: 0,
    bassDb: 0,
    bassHz: 180,
    clarityDb: 2,
    warmthDb: 0,
    compress: true,
    levelMode: 'loudness',
    targetLufs: -23,
    targetPeak: 0.95,
    maxGainDb: 24,
    limiter: true,
  },
};

export const DEFAULT_OPTIONS: RenderOptions = PRESETS.voice;

/** Centre frequencies for the tone controls. */
export const CLARITY_HZ = 3000;
export const WARMTH_HZ = 220;
/** Default low-shelf corner. Overridable per render; see `bassHz`. */
export const BASS_HZ = 180;
/** Range offered for that corner, Hz. */
export const BASS_HZ_MIN = 60;
export const BASS_HZ_MAX = 500;
