import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ABPlayer,
  computePeaks,
  type Peaks,
  type Side,
} from '@gagandeep023/audio-enhancer/audio';

import {
  DEFAULT_OPTIONS,
  type PresetName,
  PRESETS,
  type NoiseReport,
  type RenderOptions,
  type RumbleSuggestion,
  SAMPLE_RATE,
  suggestRumbleFilter,
  suggestStrength,
} from '@gagandeep023/audio-enhancer';

import {
  classify,
  decodeAudioData,
  downmixToMono,
  encodeAac,
  extractAudio,
  limitToStereo,
  type MediaKind,
  replaceVideoAudio,
} from '@gagandeep023/audio-enhancer/media';

import { DEFAULT_AUTOTUNE, type AutotuneOptions } from '@gagandeep023/audio-enhancer/autotune';
import {
  DenoiseClient,
  type EncodeFormatId,
  type RenderStats,
} from '@gagandeep023/audio-enhancer/worker';

/** Columns of waveform detail kept in memory, regardless of canvas width. */
const PEAK_BUCKETS = 2400;
/** Settling time before a control change triggers a re-render. */
const RENDER_DEBOUNCE_MS = 120;

export type SessionStatus =
  | 'idle'
  | 'decoding'
  | 'analyzing'
  | 'rendering'
  | 'ready'
  | 'error';

export interface Progress {
  label: string;
  /** Null when the operation cannot report a fraction. */
  fraction: number | null;
}

export interface SessionSource {
  file: File;
  kind: MediaKind;
  name: string;
  bytes: number;
  duration: number;
  channelCount: number;
}

export interface AutotuneSlice {
  options: AutotuneOptions;
  setOption: <K extends keyof AutotuneOptions>(key: K, value: AutotuneOptions[K]) => void;
  applied: boolean;
  running: boolean;
  error: string | null;
  progress: number | null;
  voicedFraction: number;
  meanCorrectionCents: number;
  apply: () => Promise<void>;
  revert: () => Promise<void>;
}

export interface AudioSession {
  status: SessionStatus;
  error: string | null;
  progress: Progress | null;
  source: SessionSource | null;

  options: RenderOptions;
  preset: PresetName | 'custom';
  setOption: <K extends keyof RenderOptions>(key: K, value: RenderOptions[K]) => void;
  applyPreset: (name: PresetName) => void;

  stats: RenderStats | null;
  /**
   * Set when the recording was rumble-heavy enough that the rumble filter
   * was raised past the preset's own setting, so the UI can say why.
   */
  rumble: RumbleSuggestion | null;
  /**
   * What the steady background noise is, measured from the spectrum. Null
   * when the clip is too short to measure.
   */
  noise: NoiseReport | null;
  /**
   * The denoise blend chosen for the measured background, when it was pushed
   * past what the preset asked for. Null when the preset's own was kept.
   */
  autoStrength: { from: number; to: number } | null;
  peaksBefore: Peaks | null;
  peaksAfter: Peaks | null;
  vad: Float32Array | null;
  frameSize: number;
  frames: number;

  player: ABPlayer;
  side: Side;
  setSide: (side: Side) => void;
  playing: boolean;
  currentTime: number;
  duration: number;

  processAsMono: boolean;
  setProcessAsMono: (value: boolean) => void;

  exporting: string | null;
  autotune: AutotuneSlice;
  loadFile: (file: File) => Promise<void>;
  exportAs: (formatId: string) => Promise<void>;
  reset: () => void;
}

function matchPreset(options: RenderOptions): PresetName | 'custom' {
  for (const [name, preset] of Object.entries(PRESETS)) {
    const keys = Object.keys(preset) as Array<keyof RenderOptions>;
    if (keys.every((key) => preset[key] === options[key])) {
      return name as PresetName;
    }
  }
  return 'custom';
}

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoked on the next tick: revoking synchronously can cancel the download
  // before the browser has read the blob.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export function useAudioSession(): AudioSession {
  const [status, setStatus] = useState<SessionStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [source, setSource] = useState<SessionSource | null>(null);
  const [options, setOptions] = useState<RenderOptions>(DEFAULT_OPTIONS);
  const [stats, setStats] = useState<RenderStats | null>(null);
  const [rumble, setRumble] = useState<RumbleSuggestion | null>(null);
  const [noise, setNoise] = useState<NoiseReport | null>(null);
  const [autoStrength, setAutoStrength] = useState<{ from: number; to: number } | null>(
    null,
  );
  const [peaksBefore, setPeaksBefore] = useState<Peaks | null>(null);
  const [peaksAfter, setPeaksAfter] = useState<Peaks | null>(null);
  const [vad, setVad] = useState<Float32Array | null>(null);
  const [frameSize, setFrameSize] = useState(0);
  const [frames, setFrames] = useState(0);
  const [side, setSideState] = useState<Side>('b');
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [processAsMono, setProcessAsMono] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [tuneOptions, setTuneOptions] = useState<AutotuneOptions>(DEFAULT_AUTOTUNE);
  const [tuneApplied, setTuneApplied] = useState(false);
  const [tuneRunning, setTuneRunning] = useState(false);
  const [tuneError, setTuneError] = useState<string | null>(null);
  const [tuneProgress, setTuneProgress] = useState<number | null>(null);
  const [tuneVoiced, setTuneVoiced] = useState(0);
  const [tuneCents, setTuneCents] = useState(0);

  const clientRef = useRef<DenoiseClient | null>(null);
  /** Guards against a stale load finishing after a newer one started. */
  const loadToken = useRef(0);
  const renderTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const renderInFlight = useRef(false);
  const renderPending = useRef<RenderOptions | null>(null);
  const analyzed = useRef(false);

  const [player] = useState(
    () =>
      new ABPlayer({
        onTime: setCurrentTime,
        onPlayingChange: setPlaying,
      }),
  );

  const client = useCallback(() => {
    clientRef.current ??= new DenoiseClient();
    return clientRef.current;
  }, []);

  useEffect(
    () => () => {
      if (renderTimer.current) clearTimeout(renderTimer.current);
      player.dispose();
      clientRef.current?.dispose();
    },
    [player],
  );

  /**
   * Renders, then coalesces: while one render is running, only the most
   * recent requested options are kept. Dragging a slider would otherwise
   * queue dozens of full-file renders that are obsolete on arrival.
   */
  const runRender = useCallback(
    async (next: RenderOptions) => {
      if (!analyzed.current) return;
      // A plain render discards any pitch correction, because it rebuilds
      // the processed side from the cached pass.
      setTuneApplied(false);
      if (renderInFlight.current) {
        renderPending.current = next;
        return;
      }
      renderInFlight.current = true;
      try {
        let pending: RenderOptions | null = next;
        while (pending) {
          const { channels, stats: rendered } = await client().render(pending);
          // Peaks come from the raw arrays, before the AudioBuffer takes them.
          setPeaksAfter(computePeaks(channels, PEAK_BUCKETS));
          player.setProcessed(player.createBuffer(channels, rendered.sampleRate));
          setStats(rendered);
          setStatus('ready');
          // Anything the user changed mid-render is picked up here, so only
          // the newest options are ever rendered rather than every
          // intermediate position of a slider.
          pending = renderPending.current;
          renderPending.current = null;
        }
      } catch (cause) {
        setError(messageOf(cause));
        setStatus('error');
      } finally {
        renderInFlight.current = false;
      }
    },
    [client, player],
  );

  // Debounced re-render whenever a control moves.
  useEffect(() => {
    if (!analyzed.current) return;
    if (renderTimer.current) clearTimeout(renderTimer.current);
    renderTimer.current = setTimeout(() => {
      void runRender(options);
    }, RENDER_DEBOUNCE_MS);
    return () => {
      if (renderTimer.current) clearTimeout(renderTimer.current);
    };
  }, [options, runRender]);

  const reset = useCallback(() => {
    loadToken.current++;
    analyzed.current = false;
    renderPending.current = null;
    // Cleared, not disposed: the player is memoized for the lifetime of the
    // hook, and disposing it here would leave every later call holding a
    // dead AudioContext.
    player.clear();
    void clientRef.current?.release().catch(() => {});
    setStatus('idle');
    setError(null);
    setProgress(null);
    setSource(null);
    setStats(null);
    setRumble(null);
    setNoise(null);
    setAutoStrength(null);
    setPeaksBefore(null);
    setPeaksAfter(null);
    setVad(null);
    setFrames(0);
    setFrameSize(0);
    setCurrentTime(0);
    setDuration(0);
    setSideState('b');
    setPlaying(false);
    setOptions(DEFAULT_OPTIONS);
  }, [player]);

  const loadFile = useCallback(
    async (file: File) => {
      const token = ++loadToken.current;
      const kind = classify(file);
      analyzed.current = false;

      setError(null);
      setStats(null);
      setPeaksBefore(null);
      setPeaksAfter(null);
      setStatus('decoding');
      setProgress({ label: 'Reading file', fraction: null });

      try {
        let decoded: { channels: Float32Array[]; sampleRate: number };

        if (kind === 'video') {
          setProgress({
            label: 'Loading the video engine (one-time download, about 10 MB)',
            fraction: null,
          });
          decoded = await extractAudio(file, {
            onProgress: (fraction) =>
              setProgress({ label: 'Extracting the audio track', fraction }),
          });
        } else {
          const bytes = await file.arrayBuffer();
          try {
            setProgress({ label: 'Decoding audio', fraction: null });
            decoded = await decodeAudioData(bytes);
          } catch {
            // Browsers refuse plenty of real formats: wma anywhere, ogg on
            // Safari, some flac. ffmpeg handles what they will not.
            setProgress({
              label: 'This browser cannot decode that format. Loading the fallback engine',
              fraction: null,
            });
            decoded = await extractAudio(file, {
              onProgress: (fraction) =>
                setProgress({ label: 'Decoding with ffmpeg', fraction }),
            });
          }
        }

        if (token !== loadToken.current) return;

        let channels = limitToStereo(decoded.channels);
        if (processAsMono) channels = downmixToMono(channels);

        const frameCount = channels[0].length;
        const seconds = frameCount / decoded.sampleRate;

        // The original has to become an AudioBuffer before the arrays are
        // transferred to the worker, which leaves them detached here.
        setPeaksBefore(computePeaks(channels, PEAK_BUCKETS));
        player.setOriginal(player.createBuffer(channels, decoded.sampleRate));
        setDuration(seconds);

        setSource({
          file,
          kind,
          name: file.name,
          bytes: file.size,
          duration: seconds,
          channelCount: channels.length,
        });

        setStatus('analyzing');
        setProgress({ label: 'Separating voice from noise', fraction: 0 });

        const result = await client().analyze(
          channels,
          decoded.sampleRate,
          (fraction) =>
            setProgress({ label: 'Separating voice from noise', fraction }),
        );

        if (token !== loadToken.current) return;

        setVad(result.vad);
        setFrameSize(result.frameSize);
        setFrames(result.frames);
        analyzed.current = true;

        /**
         * Speech recorded outdoors, in a car, or beside a motor comes in
         * with the voice *under* the noise and nearly all of that noise
         * below 250 Hz. The denoiser cannot help: RNNoise reads rumble like
         * this as 70% voiced and preserves it. The high-pass is what works,
         * and the preset default of 85 Hz sits an octave below the energy,
         * so a file like that used to come out still rumbling.
         *
         * The filter is raised here rather than left to the visitor, who has
         * no reason to know that a slider labelled "Rumble filter" is the
         * one that rescues their recording. Ordinary recordings measure well
         * clear of the threshold and are left on the preset exactly as
         * before.
         */
        setNoise(result.noise);

        const suggestion = suggestRumbleFilter(result.tiltDb, options.highPassHz);
        setRumble(suggestion.applies ? suggestion : null);

        /**
         * The second half of the same idea. A preset keeps a tenth of the
         * original on purpose, which is what stops a clean recording
         * sounding processed, but a tenth of a background louder than the
         * voice is still louder than the voice. On the traffic recording
         * that one constant was 26 dB of the noise left under the speech.
         */
        const strength = result.noise
          ? suggestStrength(result.noise, options.strength)
          : options.strength;

        const tuned: RenderOptions = {
          ...options,
          strength,
          ...(suggestion.applies
            ? {
                highPassHz: suggestion.highPassHz,
                highPassOrder: suggestion.highPassOrder,
              }
            : {}),
        };
        setAutoStrength(
          strength > options.strength ? { from: options.strength, to: strength } : null,
        );
        if (suggestion.applies || strength !== options.strength) setOptions(tuned);

        setStatus('rendering');
        setProgress({ label: 'Enhancing', fraction: null });
        await runRender(tuned);
        if (token !== loadToken.current) return;
        setProgress(null);
      } catch (cause) {
        if (token !== loadToken.current) return;
        setError(messageOf(cause));
        setStatus('error');
        setProgress(null);
      }
    },
    [client, options, player, processAsMono, runRender],
  );

  const setOption = useCallback(
    <K extends keyof RenderOptions>(key: K, value: RenderOptions[K]) => {
      // Once the filter is moved by hand the note explaining the automatic
      // choice no longer describes what is on screen.
      if (key === 'highPassHz' || key === 'highPassOrder') setRumble(null);
      if (key === 'strength') setAutoStrength(null);
      setOptions((current) => ({ ...current, [key]: value }));
    },
    [],
  );

  const applyPreset = useCallback(
    (name: PresetName) => {
      const preset = PRESETS[name];
      // A preset's corner is a floor, not a verdict: picking one on a
      // rumble-heavy recording must not drop the filter back under the
      // noise. `original` is the exception, since bypass means bypass.
      const auto = name !== 'original';
      const suggestion =
        auto && rumble ? suggestRumbleFilter(rumble.tiltDb, preset.highPassHz) : null;
      const strength =
        auto && noise ? suggestStrength(noise, preset.strength) : preset.strength;
      setOptions({
        ...preset,
        strength,
        ...(suggestion?.applies
          ? {
              highPassHz: suggestion.highPassHz,
              highPassOrder: suggestion.highPassOrder,
            }
          : {}),
      });
    },
    [noise, rumble],
  );

  const setSide = useCallback(
    (next: Side) => {
      player.setSide(next);
      setSideState(next);
    },
    [player],
  );

  /**
   * Reads the processed audio back out of the player for the ffmpeg exports.
   * The worker transferred those arrays away, so the AudioBuffer is the only
   * remaining copy; keeping a second one just for export would double the
   * memory a long file needs.
   */
  const processedChannels = useCallback((): {
    channels: Float32Array[];
    sampleRate: number;
  } => {
    const buffer = player.processedBuffer;
    if (!buffer) throw new Error('Nothing has been processed yet.');
    return {
      channels: Array.from({ length: buffer.numberOfChannels }, (_, c) =>
        Float32Array.from(buffer.getChannelData(c)),
      ),
      sampleRate: buffer.sampleRate,
    };
  }, [player]);

  const exportAs = useCallback(
    async (formatId: string) => {
      if (!source) return;
      setExporting(formatId);
      setError(null);
      try {
        const base = source.name.replace(/\.[^.]+$/, '');

        if (formatId === 'video') {
          setProgress({ label: 'Rebuilding the video', fraction: null });
          const { channels, sampleRate } = processedChannels();
          const blob = await replaceVideoAudio(source.file, channels, sampleRate, {
            onProgress: (fraction) =>
              setProgress({ label: 'Rebuilding the video', fraction }),
          });
          download(blob, `${base}-enhanced.mp4`);
        } else if (formatId === 'm4a') {
          setProgress({ label: 'Encoding AAC', fraction: null });
          const { channels, sampleRate } = processedChannels();
          const blob = await encodeAac(channels, sampleRate, 192, {
            onProgress: (fraction) => setProgress({ label: 'Encoding AAC', fraction }),
          });
          download(blob, `${base}-enhanced.m4a`);
        } else {
          setProgress({ label: 'Encoding', fraction: 0 });
          const encoded = await client().encode(
            options,
            formatId as EncodeFormatId,
            (fraction) => setProgress({ label: 'Encoding', fraction }),
          );
          download(
            new Blob([encoded.data as BlobPart], { type: encoded.mimeType }),
            `${base}-enhanced.${encoded.extension}`,
          );
        }
      } catch (cause) {
        setError(messageOf(cause));
      } finally {
        setExporting(null);
        setProgress(null);
      }
    },
    [client, options, processedChannels, source],
  );

  const applyAutotune = useCallback(async () => {
    if (!analyzed.current) return;
    setTuneRunning(true);
    setTuneError(null);
    setTuneProgress(0);
    try {
      const result = await client().autotune(options, tuneOptions, (fraction) =>
        setTuneProgress(fraction),
      );
      setPeaksAfter(computePeaks(result.channels, PEAK_BUCKETS));
      player.setProcessed(player.createBuffer(result.channels, result.stats.sampleRate));
      setStats(result.stats);
      setTuneVoiced(result.voicedFraction);
      setTuneCents(result.meanCorrectionCents);
      setTuneApplied(true);
    } catch (cause) {
      setTuneError(messageOf(cause));
    } finally {
      setTuneRunning(false);
      setTuneProgress(null);
    }
  }, [client, options, player, tuneOptions]);

  const revertAutotune = useCallback(async () => {
    setTuneApplied(false);
    await runRender(options);
  }, [options, runRender]);

  const setTuneOption = useCallback(
    <K extends keyof AutotuneOptions>(key: K, value: AutotuneOptions[K]) => {
      setTuneOptions((current) => ({ ...current, [key]: value }));
    },
    [],
  );

  const preset = useMemo(() => matchPreset(options), [options]);

  return {
    status,
    error,
    progress,
    source,
    options,
    preset,
    setOption,
    applyPreset,
    stats,
    rumble,
    noise,
    autoStrength,
    peaksBefore,
    peaksAfter,
    vad,
    frameSize,
    frames,
    player,
    side,
    setSide,
    playing,
    currentTime,
    duration,
    processAsMono,
    setProcessAsMono,
    exporting,
    autotune: {
      options: tuneOptions,
      setOption: setTuneOption,
      applied: tuneApplied,
      running: tuneRunning,
      error: tuneError,
      progress: tuneProgress,
      voicedFraction: tuneVoiced,
      meanCorrectionCents: tuneCents,
      apply: applyAutotune,
      revert: revertAutotune,
    },
    loadFile,
    exportAs,
    reset,
  };
}

export { SAMPLE_RATE };
