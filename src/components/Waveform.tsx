import { useCallback, useEffect, useRef } from 'react';
import styles from './Waveform.module.css';
import {
  type Peaks,
  type Side,
  vadToBuckets,
} from '@gagandeep023/audio-enhancer/audio';

import { formatDuration } from '@gagandeep023/audio-enhancer/media';

interface WaveformProps {
  before: Peaks | null;
  after: Peaks | null;
  vad: Float32Array | null;
  frameSize: number;
  frames: number;
  duration: number;
  currentTime: number;
  side: Side;
  onSeek: (seconds: number) => void;
}

const HEIGHT = 210;
const LANE_GAP = 14;
const PADDING = 10;

const COLORS = {
  before: '#ffb86b',
  after: '#64ffda',
  vad: 'rgba(255, 255, 255, 0.028)',
  axis: '#242428',
  divider: '#1c1c20',
  playhead: '#ffffff',
  label: '#5e5e68',
};

function sample(data: Float32Array, buckets: number, x: number, width: number): number {
  const index = Math.min(buckets - 1, Math.floor((x / width) * buckets));
  return data[index] ?? 0;
}

/** Largest excursion in either direction, used to scale a lane to fit. */
function peakOf(peaks: Peaks): number {
  let highest = 0;
  for (let i = 0; i < peaks.buckets; i++) {
    const v = Math.max(Math.abs(peaks.min[i]), Math.abs(peaks.max[i]));
    if (v > highest) highest = v;
  }
  return highest;
}

interface LaneOptions {
  peaks: Peaks;
  top: number;
  height: number;
  color: string;
  active: boolean;
  label: string;
}

function drawLane(
  ctx: CanvasRenderingContext2D,
  width: number,
  { peaks, top, height, color, active, label }: LaneOptions,
): void {
  const mid = top + height / 2;
  // Each lane is scaled to its own peak. Drawing both against one absolute
  // scale would be useless here: the enhanced side is routinely 25 dB louder,
  // which flattens the original into a line and hides the noise floor that
  // is the entire point of the comparison.
  const peak = peakOf(peaks);
  const scale = (height / 2 - 3) / Math.max(peak, 1e-4);

  ctx.beginPath();
  for (let x = 0; x < width; x++) {
    ctx.lineTo(x, mid - sample(peaks.max, peaks.buckets, x, width) * scale);
  }
  for (let x = width - 1; x >= 0; x--) {
    ctx.lineTo(x, mid - sample(peaks.min, peaks.buckets, x, width) * scale);
  }
  ctx.closePath();
  ctx.globalAlpha = active ? 0.4 : 0.22;
  ctx.fillStyle = color;
  ctx.fill();

  // RMS core: peaks alone over-report how loud something sounds, so the
  // solid body shows where the energy really sits.
  ctx.beginPath();
  for (let x = 0; x < width; x++) {
    ctx.lineTo(x, mid - sample(peaks.rms, peaks.buckets, x, width) * scale);
  }
  for (let x = width - 1; x >= 0; x--) {
    ctx.lineTo(x, mid + sample(peaks.rms, peaks.buckets, x, width) * scale);
  }
  ctx.closePath();
  ctx.globalAlpha = active ? 0.95 : 0.45;
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.strokeStyle = COLORS.axis;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, Math.round(mid) + 0.5);
  ctx.lineTo(width, Math.round(mid) + 0.5);
  ctx.stroke();

  ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = active ? color : COLORS.label;
  ctx.globalAlpha = active ? 0.9 : 0.6;
  ctx.fillText(label, 10, top + 13);
  ctx.globalAlpha = 1;

  // Each lane says what full height means for it, so the independent
  // scaling never reads as a claim that the two are the same loudness.
  const peakDb = 20 * Math.log10(Math.max(peak, 1e-6));
  ctx.fillStyle = COLORS.label;
  ctx.textAlign = 'right';
  ctx.fillText(`peak ${peakDb.toFixed(1)} dBFS`, width - 10, top + 13);
  ctx.textAlign = 'left';
}

export function Waveform({
  before,
  after,
  vad,
  frameSize,
  frames,
  duration,
  currentTime,
  side,
  onSeek,
}: WaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragging = useRef(false);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const ratio = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    if (width === 0) return;

    if (canvas.width !== Math.round(width * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(HEIGHT * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, HEIGHT);

    // Speech regions, so it is visible which stretches the detector treated
    // as voice and which it measured as noise floor.
    if (vad && frames > 0 && frameSize > 0) {
      const columns = vadToBuckets(vad, frameSize, frames, Math.floor(width));
      ctx.fillStyle = COLORS.vad;
      for (let x = 0; x < columns.length; x++) {
        if (columns[x] > 0.5) ctx.fillRect(x, 0, 1, HEIGHT);
      }
    }

    const laneHeight = (HEIGHT - PADDING * 2 - LANE_GAP) / 2;

    if (before) {
      drawLane(ctx, width, {
        peaks: before,
        top: PADDING,
        height: laneHeight,
        color: COLORS.before,
        active: side === 'a',
        label: 'original',
      });
    }

    ctx.strokeStyle = COLORS.divider;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(PADDING + laneHeight + LANE_GAP / 2) + 0.5);
    ctx.lineTo(width, Math.round(PADDING + laneHeight + LANE_GAP / 2) + 0.5);
    ctx.stroke();

    if (after) {
      drawLane(ctx, width, {
        peaks: after,
        top: PADDING + laneHeight + LANE_GAP,
        height: laneHeight,
        color: COLORS.after,
        active: side === 'b',
        label: 'enhanced',
      });
    }

    if (duration > 0) {
      const x = Math.round((currentTime / duration) * width);
      ctx.strokeStyle = COLORS.playhead;
      ctx.globalAlpha = 0.8;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, HEIGHT);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }, [after, before, currentTime, duration, frameSize, frames, side, vad]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => draw());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [draw]);

  const seekFromEvent = useCallback(
    (clientX: number) => {
      const canvas = canvasRef.current;
      if (!canvas || duration <= 0) return;
      const rect = canvas.getBoundingClientRect();
      const fraction = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      onSeek(fraction * duration);
    },
    [duration, onSeek],
  );

  if (!before && !after) {
    return (
      <div className={styles.wrap}>
        <div className={styles.empty}>No audio loaded</div>
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        onPointerDown={(event) => {
          dragging.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          seekFromEvent(event.clientX);
        }}
        onPointerMove={(event) => {
          if (dragging.current) seekFromEvent(event.clientX);
        }}
        onPointerUp={() => {
          dragging.current = false;
        }}
        onPointerCancel={() => {
          dragging.current = false;
        }}
      />
      <div className={styles.times}>
        <span>{formatDuration(currentTime)}</span>
        <span className={styles.note}>
          each lane scaled to its own peak · shaded where speech was detected
        </span>
        <span>{formatDuration(duration)}</span>
      </div>
    </div>
  );
}
