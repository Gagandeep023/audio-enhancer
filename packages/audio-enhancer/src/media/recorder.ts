/**
 * Microphone capture for the record-in-browser path.
 *
 * The browser's own voice processing is switched off on purpose. Chrome
 * applies noise suppression, echo cancellation and auto gain by default,
 * which would quietly clean the audio before this tool ever sees it: the
 * before/after comparison would show almost no difference, and whatever the
 * browser did would be baked in and unremovable.
 */

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
  'audio/mpeg',
];

export function isRecordingSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== 'undefined'
  );
}

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  return PREFERRED_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
}

export interface RecorderHooks {
  /** Peak level 0..1, for the meter. */
  onLevel?: (level: number) => void;
  /** Elapsed seconds. */
  onTick?: (seconds: number) => void;
}

export class MicRecorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private meterFrame = 0;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private readonly hooks: RecorderHooks;

  constructor(hooks: RecorderHooks = {}) {
    this.hooks = hooks;
  }

  async start(): Promise<void> {
    if (this.recorder) throw new Error('already recording');
    if (!isRecordingSupported()) {
      throw new Error('This browser cannot record audio.');
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });

    const mimeType = pickMimeType();
    this.recorder = new MediaRecorder(
      this.stream,
      mimeType ? { mimeType } : undefined,
    );
    this.chunks = [];
    this.recorder.ondataavailable = (event) => {
      if (event.data.size > 0) this.chunks.push(event.data);
    };
    // One second per chunk, so a long take is not held as a single blob.
    this.recorder.start(1000);
    this.startedAt = performance.now();

    this.startMeter();
    if (this.hooks.onTick) {
      this.tickTimer = setInterval(() => {
        this.hooks.onTick?.((performance.now() - this.startedAt) / 1000);
      }, 200);
    }
  }

  private startMeter(): void {
    if (!this.hooks.onLevel || !this.stream) return;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    this.context = new AudioCtx();
    const source = this.context.createMediaStreamSource(this.stream);
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 1024;
    source.connect(this.analyser);

    const samples = new Float32Array(this.analyser.fftSize);
    const tick = () => {
      if (!this.analyser) return;
      this.analyser.getFloatTimeDomainData(samples);
      let peak = 0;
      for (const sample of samples) {
        const v = Math.abs(sample);
        if (v > peak) peak = v;
      }
      this.hooks.onLevel?.(peak);
      this.meterFrame = requestAnimationFrame(tick);
    };
    this.meterFrame = requestAnimationFrame(tick);
  }

  get isRecording(): boolean {
    return this.recorder?.state === 'recording';
  }

  get elapsedSeconds(): number {
    return this.recorder ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  /** Stops capture and returns everything recorded as one blob. */
  async stop(): Promise<{ blob: Blob; mimeType: string }> {
    const recorder = this.recorder;
    if (!recorder) throw new Error('not recording');

    const finished = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.stop();
    await finished;

    const mimeType = recorder.mimeType || 'audio/webm';
    const blob = new Blob(this.chunks, { type: mimeType });
    this.teardown();
    return { blob, mimeType };
  }

  /** Abandons the take and releases the microphone. */
  cancel(): void {
    if (this.recorder?.state === 'recording') {
      this.recorder.onstop = null;
      this.recorder.stop();
    }
    this.teardown();
  }

  private teardown(): void {
    if (this.meterFrame) cancelAnimationFrame(this.meterFrame);
    this.meterFrame = 0;
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
    this.analyser = null;
    void this.context?.close().catch(() => {});
    this.context = null;
    // Releasing every track is what turns the browser's recording indicator
    // off; stopping the recorder alone leaves the mic open.
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    this.recorder = null;
    this.chunks = [];
  }
}

/** Extension matching what MediaRecorder actually produced. */
export function recordingExtension(mimeType: string): string {
  if (mimeType.includes('webm')) return 'webm';
  if (mimeType.includes('ogg')) return 'ogg';
  if (mimeType.includes('mp4')) return 'm4a';
  if (mimeType.includes('mpeg')) return 'mp3';
  return 'webm';
}
