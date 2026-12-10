export type Side = 'a' | 'b';

export interface ABPlayerHooks {
  onTime?: (seconds: number) => void;
  onEnded?: () => void;
  onPlayingChange?: (playing: boolean) => void;
}

/** Crossfade length when switching sides. Long enough to avoid a click. */
const SWITCH_SECONDS = 0.02;

/**
 * Plays the original and the processed audio in lockstep so switching
 * between them is instant and at the same position.
 *
 * Both buffers run as separate sources at all times and only the gains
 * change. Starting a source on demand instead would mean a gap, and
 * restarting at the current position would drift: comparing two versions is
 * only meaningful if the playhead does not move when you switch.
 */
export class ABPlayer {
  private context: AudioContext | null = null;
  private gainA: GainNode | null = null;
  private gainB: GainNode | null = null;
  private sourceA: AudioBufferSourceNode | null = null;
  private sourceB: AudioBufferSourceNode | null = null;

  private bufferA: AudioBuffer | null = null;
  private bufferB: AudioBuffer | null = null;

  private side: Side = 'b';
  private playing = false;
  /** context.currentTime when the current run started. */
  private startedAt = 0;
  /** Position within the buffer that the current run started from. */
  private startOffset = 0;
  private frame = 0;
  private readonly hooks: ABPlayerHooks;

  constructor(hooks: ABPlayerHooks = {}) {
    this.hooks = hooks;
  }

  /** Created lazily: constructing an AudioContext before a gesture gets it suspended. */
  private ensureContext(): AudioContext {
    if (this.context) return this.context;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) throw new Error('This browser has no Web Audio support.');

    this.context = new AudioCtx();
    this.gainA = this.context.createGain();
    this.gainB = this.context.createGain();
    this.gainA.connect(this.context.destination);
    this.gainB.connect(this.context.destination);
    this.applyGains(0);
    return this.context;
  }

  /** Turns Float32 channel data into an AudioBuffer this context can play. */
  createBuffer(channels: readonly Float32Array[], sampleRate: number): AudioBuffer {
    const context = this.ensureContext();
    const buffer = context.createBuffer(
      channels.length,
      channels[0].length,
      sampleRate,
    );
    for (let c = 0; c < channels.length; c++) {
      // Writing into the channel's own array rather than copyToChannel:
      // identical effect, and it sidesteps the ArrayBuffer-vs-SharedArrayBuffer
      // narrowing that copyToChannel's signature demands.
      buffer.getChannelData(c).set(channels[c]);
    }
    return buffer;
  }

  get duration(): number {
    return this.bufferA?.duration ?? this.bufferB?.duration ?? 0;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get currentSide(): Side {
    return this.side;
  }

  get originalBuffer(): AudioBuffer | null {
    return this.bufferA;
  }

  /** The processed side, which the ffmpeg exports read their audio from. */
  get processedBuffer(): AudioBuffer | null {
    return this.bufferB;
  }

  get currentTime(): number {
    if (!this.playing || !this.context) return this.startOffset;
    const elapsed = this.context.currentTime - this.startedAt;
    return Math.min(this.startOffset + elapsed, this.duration);
  }

  setOriginal(buffer: AudioBuffer): void {
    this.bufferA = buffer;
    if (this.playing) this.restart(this.currentTime);
  }

  /**
   * Swaps in a freshly rendered result. Playback is restarted at the same
   * position so a control change is heard immediately rather than at the
   * next play.
   */
  setProcessed(buffer: AudioBuffer): void {
    this.bufferB = buffer;
    if (this.playing) this.restart(this.currentTime);
  }

  setSide(side: Side): void {
    if (side === this.side) return;
    this.side = side;
    this.applyGains(SWITCH_SECONDS);
  }

  toggleSide(): Side {
    this.setSide(this.side === 'a' ? 'b' : 'a');
    return this.side;
  }

  private applyGains(rampSeconds: number): void {
    const context = this.context;
    if (!context || !this.gainA || !this.gainB) return;
    const now = context.currentTime;
    const targetA = this.side === 'a' ? 1 : 0;

    for (const [gain, target] of [
      [this.gainA, targetA],
      [this.gainB, 1 - targetA],
    ] as const) {
      gain.gain.cancelScheduledValues(now);
      if (rampSeconds <= 0) {
        gain.gain.setValueAtTime(target, now);
      } else {
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(target, now + rampSeconds);
      }
    }
  }

  async play(from?: number): Promise<void> {
    const context = this.ensureContext();
    if (context.state === 'suspended') await context.resume();
    this.restart(from ?? this.currentTime);
  }

  private restart(offset: number): void {
    const context = this.ensureContext();
    const duration = this.duration;
    const at = offset >= duration ? 0 : Math.max(0, offset);

    this.stopSources();

    this.sourceA = this.makeSource(this.bufferA, this.gainA);
    this.sourceB = this.makeSource(this.bufferB, this.gainB);
    if (!this.sourceA && !this.sourceB) return;

    this.startedAt = context.currentTime;
    this.startOffset = at;
    this.playing = true;
    this.applyGains(0);

    // One source drives the ended event; both are the same length.
    const driver = this.sourceB ?? this.sourceA;
    if (driver) {
      driver.onended = () => {
        // Ignore the ended event that a deliberate stop() produces.
        if (driver !== (this.sourceB ?? this.sourceA)) return;
        this.playing = false;
        this.startOffset = 0;
        this.stopSources();
        this.stopClock();
        this.hooks.onPlayingChange?.(false);
        this.hooks.onTime?.(0);
        this.hooks.onEnded?.();
      };
    }

    this.sourceA?.start(0, at);
    this.sourceB?.start(0, at);
    this.hooks.onPlayingChange?.(true);
    this.startClock();
  }

  private makeSource(
    buffer: AudioBuffer | null,
    gain: GainNode | null,
  ): AudioBufferSourceNode | null {
    if (!buffer || !gain || !this.context) return null;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    return source;
  }

  pause(): void {
    if (!this.playing) return;
    const at = this.currentTime;
    this.stopSources();
    this.playing = false;
    this.startOffset = at;
    this.stopClock();
    this.hooks.onPlayingChange?.(false);
    this.hooks.onTime?.(at);
  }

  async toggle(): Promise<void> {
    if (this.playing) this.pause();
    else await this.play();
  }

  seek(seconds: number): void {
    const at = Math.max(0, Math.min(seconds, this.duration));
    if (this.playing) {
      this.restart(at);
    } else {
      this.startOffset = at;
      this.hooks.onTime?.(at);
    }
  }

  private stopSources(): void {
    for (const source of [this.sourceA, this.sourceB]) {
      if (!source) continue;
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Already stopped; nothing to undo.
      }
      source.disconnect();
    }
    this.sourceA = null;
    this.sourceB = null;
  }

  private startClock(): void {
    if (!this.hooks.onTime) return;
    const tick = () => {
      if (!this.playing) return;
      this.hooks.onTime?.(this.currentTime);
      this.frame = requestAnimationFrame(tick);
    };
    this.stopClock();
    this.frame = requestAnimationFrame(tick);
  }

  private stopClock(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  /**
   * Drops the loaded audio but keeps the AudioContext alive, so starting a
   * new file does not need another user gesture to unlock playback.
   */
  clear(): void {
    this.stopSources();
    this.stopClock();
    this.playing = false;
    this.startOffset = 0;
    this.bufferA = null;
    this.bufferB = null;
    this.side = 'b';
    this.applyGains(0);
  }

  dispose(): void {
    this.stopSources();
    this.stopClock();
    this.playing = false;
    this.bufferA = null;
    this.bufferB = null;
    void this.context?.close().catch(() => {});
    this.context = null;
    this.gainA = null;
    this.gainB = null;
  }
}
