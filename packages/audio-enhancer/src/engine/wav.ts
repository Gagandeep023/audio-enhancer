/** Bit depths the WAV writer supports. 32 means IEEE float, not integer. */
export type WavBitDepth = 16 | 24 | 32;

const FORMAT_PCM = 1;
const FORMAT_FLOAT = 3;

/**
 * Writes a RIFF/WAVE file. Lossless and instant, so it is the default
 * export: nothing else has to be loaded to produce it.
 */
export function encodeWav(
  channels: readonly Float32Array[],
  sampleRate: number,
  bitDepth: WavBitDepth = 16,
): ArrayBuffer {
  if (channels.length === 0) throw new Error('no channels to encode');
  const frames = channels[0].length;
  for (const ch of channels) {
    if (ch.length !== frames) throw new Error('channels must be equal length');
  }

  const channelCount = channels.length;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = channelCount * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const format = bitDepth === 32 ? FORMAT_FLOAT : FORMAT_PCM;

  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let frame = 0; frame < frames; frame++) {
    for (let c = 0; c < channelCount; c++) {
      const sample = channels[c][frame];
      const clamped = sample > 1 ? 1 : sample < -1 ? -1 : sample;
      switch (bitDepth) {
        case 16: {
          // Asymmetric scaling: int16 reaches -32768 but only +32767.
          const v = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
          view.setInt16(offset, Math.round(v), true);
          break;
        }
        case 24: {
          const v = Math.round(
            clamped < 0 ? clamped * 0x800000 : clamped * 0x7fffff,
          );
          view.setUint8(offset, v & 0xff);
          view.setUint8(offset + 1, (v >> 8) & 0xff);
          view.setUint8(offset + 2, (v >> 16) & 0xff);
          break;
        }
        case 32:
          view.setFloat32(offset, clamped, true);
          break;
      }
      offset += bytesPerSample;
    }
  }

  return buffer;
}

export interface DecodedWav {
  channels: Float32Array[];
  sampleRate: number;
}

/**
 * Minimal RIFF reader, used to bring audio back out of ffmpeg.wasm (which
 * hands over a .wav) without paying for a second Web Audio decode.
 *
 * Handles 16/24/32-bit integer and 32/64-bit float PCM, and skips unknown
 * chunks, which covers everything ffmpeg writes here.
 */
export function decodeWav(buffer: ArrayBuffer): DecodedWav {
  const view = new DataView(buffer);
  const ascii = (offset: number, length: number) => {
    let s = '';
    for (let i = 0; i < length; i++) s += String.fromCharCode(view.getUint8(offset + i));
    return s;
  };

  if (buffer.byteLength < 12 || ascii(0, 4) !== 'RIFF' || ascii(8, 4) !== 'WAVE') {
    throw new Error('not a RIFF/WAVE file');
  }

  let format = FORMAT_PCM;
  let channelCount = 0;
  let sampleRate = 0;
  let bitDepth = 0;
  let dataOffset = -1;
  let dataBytes = 0;

  let cursor = 12;
  while (cursor + 8 <= buffer.byteLength) {
    const id = ascii(cursor, 4);
    const size = view.getUint32(cursor + 4, true);
    const body = cursor + 8;

    if (id === 'fmt ') {
      format = view.getUint16(body, true);
      channelCount = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bitDepth = view.getUint16(body + 14, true);
      // WAVE_FORMAT_EXTENSIBLE hides the real format in the extension.
      if (format === 0xfffe && size >= 40) {
        format = view.getUint16(body + 24, true);
      }
    } else if (id === 'data') {
      dataOffset = body;
      dataBytes = Math.min(size, buffer.byteLength - body);
    }

    // Chunks are word-aligned, so odd sizes carry a pad byte.
    cursor = body + size + (size % 2);
  }

  if (dataOffset < 0 || channelCount === 0 || bitDepth === 0) {
    throw new Error('WAVE file is missing fmt or data');
  }

  const bytesPerSample = bitDepth / 8;
  const frames = Math.floor(dataBytes / (bytesPerSample * channelCount));
  const channels = Array.from(
    { length: channelCount },
    () => new Float32Array(frames),
  );

  for (let frame = 0; frame < frames; frame++) {
    for (let c = 0; c < channelCount; c++) {
      const at = dataOffset + (frame * channelCount + c) * bytesPerSample;
      let value: number;
      if (format === FORMAT_FLOAT) {
        value = bitDepth === 64 ? view.getFloat64(at, true) : view.getFloat32(at, true);
      } else if (bitDepth === 16) {
        value = view.getInt16(at, true) / 0x8000;
      } else if (bitDepth === 24) {
        const raw =
          view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getUint8(at + 2) << 16);
        // Sign-extend the 24-bit value.
        value = (raw & 0x800000 ? raw - 0x1000000 : raw) / 0x800000;
      } else if (bitDepth === 32) {
        value = view.getInt32(at, true) / 0x80000000;
      } else if (bitDepth === 8) {
        value = (view.getUint8(at) - 128) / 128;
      } else {
        throw new Error(`unsupported WAVE bit depth: ${bitDepth}`);
      }
      channels[c][frame] = value;
    }
  }

  return { channels, sampleRate };
}
