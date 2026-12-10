/** One recognised span of speech. */
export interface TranscriptSegment {
  /** Seconds from the start of the audio. */
  start: number;
  /** Seconds from the start. May be null if the model never closed the span. */
  end: number | null;
  text: string;
}

export interface Transcript {
  text: string;
  segments: TranscriptSegment[];
  /** BCP-47-ish code the model decided on, when it was not told. */
  language?: string;
  /** Seconds of audio the transcript covers. */
  duration: number;
}

/**
 * Pads to the hh:mm:ss,mmm that subtitle formats expect.
 *
 * `decimal` differs between them: SRT uses a comma, WebVTT a full stop, and
 * players reject the wrong one.
 */
function timecode(seconds: number, decimal: ',' | '.'): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSeconds = (totalMs - ms) / 1000;
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}${decimal}${pad(ms, 3)}`;
}

/**
 * Fills in any end time the model left open, and guarantees each segment
 * ends after it starts. A subtitle with a zero or negative duration is
 * silently dropped by most players.
 */
function resolveSegments(
  segments: readonly TranscriptSegment[],
  duration: number,
): Array<{ start: number; end: number; text: string }> {
  const MINIMUM = 0.2;
  return segments
    .map((segment, index) => {
      const next = segments[index + 1];
      const fallback = next ? next.start : Math.max(duration, segment.start + MINIMUM);
      const end = segment.end ?? fallback;
      return {
        start: segment.start,
        end: Math.max(end, segment.start + MINIMUM),
        text: segment.text.trim(),
      };
    })
    .filter((segment) => segment.text.length > 0);
}

/** SubRip. 1-based indices, comma decimal, blank line between cues. */
export function toSrt(transcript: Transcript): string {
  const segments = resolveSegments(transcript.segments, transcript.duration);
  return (
    segments
      .map((segment, index) =>
        [
          index + 1,
          `${timecode(segment.start, ',')} --> ${timecode(segment.end, ',')}`,
          segment.text,
        ].join('\n'),
      )
      .join('\n\n') + '\n'
  );
}

/** WebVTT. Full-stop decimal, and the WEBVTT header is mandatory. */
export function toVtt(transcript: Transcript): string {
  const segments = resolveSegments(transcript.segments, transcript.duration);
  return (
    'WEBVTT\n\n' +
    segments
      .map((segment) =>
        `${timecode(segment.start, '.')} --> ${timecode(segment.end, '.')}\n${segment.text}`,
      )
      .join('\n\n') +
    '\n'
  );
}

/** Plain text, optionally with a [mm:ss] marker per line. */
export function toPlainText(
  transcript: Transcript,
  withTimestamps = false,
): string {
  if (!withTimestamps) {
    return transcript.segments
      .map((segment) => segment.text.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  return resolveSegments(transcript.segments, transcript.duration)
    .map((segment) => {
      const total = Math.floor(segment.start);
      const m = Math.floor(total / 60);
      const s = total % 60;
      return `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}] ${segment.text}`;
    })
    .join('\n');
}

export const TRANSCRIPT_FORMATS = ['txt', 'txt-timestamped', 'srt', 'vtt'] as const;
export type TranscriptFormat = (typeof TRANSCRIPT_FORMATS)[number];

export function formatTranscript(
  transcript: Transcript,
  format: TranscriptFormat,
): { text: string; extension: string; mimeType: string } {
  switch (format) {
    case 'srt':
      return { text: toSrt(transcript), extension: 'srt', mimeType: 'application/x-subrip' };
    case 'vtt':
      return { text: toVtt(transcript), extension: 'vtt', mimeType: 'text/vtt' };
    case 'txt-timestamped':
      return { text: toPlainText(transcript, true), extension: 'txt', mimeType: 'text/plain' };
    case 'txt':
      return { text: toPlainText(transcript, false), extension: 'txt', mimeType: 'text/plain' };
  }
}

/** Rough word count, used for the words-per-minute readout. */
export function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}
