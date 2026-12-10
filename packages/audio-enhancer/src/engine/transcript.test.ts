import { describe, expect, it } from 'vitest';
import {
  formatTranscript,
  toPlainText,
  toSrt,
  toVtt,
  wordCount,
  type Transcript,
} from './transcript';

const sample: Transcript = {
  text: 'Hello there. General Kenobi.',
  duration: 10,
  segments: [
    { start: 0, end: 2.5, text: 'Hello there.' },
    { start: 3, end: 5.25, text: ' General Kenobi.' },
  ],
};

describe('toSrt', () => {
  it('numbers cues from 1 and uses a comma decimal', () => {
    const srt = toSrt(sample);
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:02,500\nHello there.');
    expect(srt).toContain('2\n00:00:03,000 --> 00:00:05,250\nGeneral Kenobi.');
  });

  it('separates cues with a blank line and ends with a newline', () => {
    const srt = toSrt(sample);
    expect(srt.split('\n\n')).toHaveLength(2);
    expect(srt.endsWith('\n')).toBe(true);
  });

  it('formats hours correctly', () => {
    const srt = toSrt({
      duration: 7000,
      text: 'x',
      segments: [{ start: 3661.5, end: 3662, text: 'x' }],
    });
    expect(srt).toContain('01:01:01,500 --> 01:01:02,000');
  });
});

describe('toVtt', () => {
  it('starts with the mandatory WEBVTT header', () => {
    expect(toVtt(sample).startsWith('WEBVTT\n\n')).toBe(true);
  });

  it('uses a full stop decimal, not a comma', () => {
    const vtt = toVtt(sample);
    expect(vtt).toContain('00:00:00.000 --> 00:00:02.500');
    expect(vtt).not.toContain(',500');
  });

  it('omits cue numbers, which VTT does not require', () => {
    expect(toVtt(sample)).not.toMatch(/\n1\n/);
  });
});

describe('open-ended segments', () => {
  it('borrows the next segment start when the model left the end open', () => {
    const srt = toSrt({
      duration: 10,
      text: 'a b',
      segments: [
        { start: 0, end: null, text: 'a' },
        { start: 4, end: 6, text: 'b' },
      ],
    });
    expect(srt).toContain('00:00:00,000 --> 00:00:04,000');
  });

  it('falls back to the clip duration for a trailing open segment', () => {
    const srt = toSrt({
      duration: 9,
      text: 'a',
      segments: [{ start: 2, end: null, text: 'a' }],
    });
    expect(srt).toContain('00:00:02,000 --> 00:00:09,000');
  });

  it('never emits a cue that ends before it starts', () => {
    // Players silently drop a zero-length or inverted cue.
    const srt = toSrt({
      duration: 1,
      text: 'a',
      segments: [{ start: 5, end: 3, text: 'a' }],
    });
    expect(srt).toContain('00:00:05,000 --> 00:00:05,200');
  });

  it('drops empty segments rather than emitting blank cues', () => {
    const srt = toSrt({
      duration: 5,
      text: 'a',
      segments: [
        { start: 0, end: 1, text: '   ' },
        { start: 1, end: 2, text: 'a' },
      ],
    });
    expect(srt.trim().split('\n\n')).toHaveLength(1);
    expect(srt).toContain('1\n');
  });

  it('clamps a negative start to zero', () => {
    expect(toSrt({ duration: 2, text: 'a', segments: [{ start: -1, end: 1, text: 'a' }] }))
      .toContain('00:00:00,000');
  });
});

describe('toPlainText', () => {
  it('joins segments into one paragraph by default', () => {
    expect(toPlainText(sample)).toBe('Hello there. General Kenobi.');
  });

  it('prefixes each line with mm:ss when asked', () => {
    const text = toPlainText(sample, true);
    expect(text).toBe('[00:00] Hello there.\n[00:03] General Kenobi.');
  });

  it('formats minutes past 60 without rolling over', () => {
    const text = toPlainText(
      { duration: 200, text: 'x', segments: [{ start: 125, end: 126, text: 'x' }] },
      true,
    );
    expect(text).toBe('[02:05] x');
  });

  it('collapses runs of whitespace', () => {
    expect(
      toPlainText({ duration: 1, text: '', segments: [{ start: 0, end: 1, text: 'a   b' }] }),
    ).toBe('a b');
  });
});

describe('formatTranscript', () => {
  it('returns the right extension and media type for each format', () => {
    expect(formatTranscript(sample, 'srt')).toMatchObject({
      extension: 'srt',
      mimeType: 'application/x-subrip',
    });
    expect(formatTranscript(sample, 'vtt')).toMatchObject({
      extension: 'vtt',
      mimeType: 'text/vtt',
    });
    expect(formatTranscript(sample, 'txt')).toMatchObject({
      extension: 'txt',
      mimeType: 'text/plain',
    });
    expect(formatTranscript(sample, 'txt-timestamped').text).toContain('[00:00]');
  });
});

describe('wordCount', () => {
  it('counts words, not characters', () => {
    expect(wordCount('one two three')).toBe(3);
    expect(wordCount('  spaced   out  ')).toBe(2);
    expect(wordCount('')).toBe(0);
    expect(wordCount('   ')).toBe(0);
  });
});
