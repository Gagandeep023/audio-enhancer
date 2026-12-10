import { describe, expect, it } from 'vitest';
import {
  baseNameOf,
  classify,
  extensionOf,
  formatBytes,
  formatById,
  formatDuration,
  formatsFor,
  isRecognized,
} from './formats';

const fileOf = (name: string, type = '') => new File([new Uint8Array(1)], name, { type });

describe('classify', () => {
  it('trusts an explicit MIME type', () => {
    expect(classify(fileOf('clip.bin', 'video/mp4'))).toBe('video');
    expect(classify(fileOf('clip.bin', 'audio/mpeg'))).toBe('audio');
  });

  it('falls back to the extension, which is what browsers leave empty', () => {
    // Chrome reports no type at all for mkv and several others.
    expect(classify(fileOf('movie.mkv'))).toBe('video');
    expect(classify(fileOf('song.flac'))).toBe('audio');
  });

  it('is case insensitive', () => {
    expect(classify(fileOf('MOVIE.MOV'))).toBe('video');
  });

  it('treats anything unrecognized as audio rather than refusing it', () => {
    expect(classify(fileOf('mystery.xyz'))).toBe('audio');
  });
});

describe('isRecognized', () => {
  it('accepts known extensions and MIME types', () => {
    expect(isRecognized(fileOf('a.mp3'))).toBe(true);
    expect(isRecognized(fileOf('a.unknown', 'audio/weird'))).toBe(true);
  });

  it('rejects unrelated files', () => {
    expect(isRecognized(fileOf('notes.pdf', 'application/pdf'))).toBe(false);
    expect(isRecognized(fileOf('archive.zip'))).toBe(false);
  });
});

describe('name helpers', () => {
  it('extracts extensions', () => {
    expect(extensionOf('a/b/c.WAV')).toBe('wav');
    expect(extensionOf('noextension')).toBe('');
  });

  it('strips the extension for the download name', () => {
    expect(baseNameOf('my recording.wav')).toBe('my recording');
    expect(baseNameOf('archive.tar.gz')).toBe('archive.tar');
    expect(baseNameOf('.hidden')).toBe('.hidden');
  });
});

describe('formatsFor', () => {
  it('hides the video export for audio sources', () => {
    expect(formatsFor('audio').some((f) => f.id === 'video')).toBe(false);
    expect(formatsFor('video').some((f) => f.id === 'video')).toBe(true);
  });

  it('always offers at least one format that needs no extra download', () => {
    for (const kind of ['audio', 'video'] as const) {
      expect(formatsFor(kind).some((f) => !f.needsFfmpeg)).toBe(true);
    }
  });

  it('looks formats up by id and rejects unknown ones', () => {
    expect(formatById('mp3-192').extension).toBe('mp3');
    expect(() => formatById('nope')).toThrow(/unknown export format/);
  });
});

describe('formatBytes', () => {
  it('scales units', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(3 * 1024 ** 3)).toBe('3.00 GB');
  });
});

describe('formatDuration', () => {
  it('formats minutes and hours', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(9)).toBe('0:09');
    expect(formatDuration(75)).toBe('1:15');
    expect(formatDuration(3661)).toBe('1:01:01');
  });

  it('refuses to invent a value for a bad duration', () => {
    expect(formatDuration(Number.NaN)).toBe('--:--');
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('--:--');
    expect(formatDuration(-1)).toBe('--:--');
  });
});
