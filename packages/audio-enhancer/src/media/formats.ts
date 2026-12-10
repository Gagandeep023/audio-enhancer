/** What kind of media a dropped file is, which decides the decode path. */
export type MediaKind = 'audio' | 'video';

export const AUDIO_EXTENSIONS = [
  'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'wma', 'aiff', 'aif', 'caf', 'amr',
] as const;

export const VIDEO_EXTENSIONS = [
  'mp4', 'mov', 'mkv', 'avi', 'wmv', 'webm', 'm4v', 'flv', 'mpeg', 'mpg', '3gp',
] as const;

export const ACCEPTED_EXTENSIONS = [...AUDIO_EXTENSIONS, ...VIDEO_EXTENSIONS];

/** For the file input's accept attribute. */
export const ACCEPT_ATTRIBUTE = [
  'audio/*',
  'video/*',
  ...ACCEPTED_EXTENSIONS.map((ext) => `.${ext}`),
].join(',');

export function extensionOf(name: string): string {
  const at = name.lastIndexOf('.');
  return at < 0 ? '' : name.slice(at + 1).toLowerCase();
}

export function baseNameOf(name: string): string {
  const at = name.lastIndexOf('.');
  return at <= 0 ? name : name.slice(0, at);
}

/**
 * Decides whether to treat a file as video. The MIME type is checked first
 * and the extension second, because browsers leave `type` empty for plenty
 * of real files (mkv and flac among them).
 */
export function classify(file: File): MediaKind {
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'audio';
  const extension = extensionOf(file.name);
  return (VIDEO_EXTENSIONS as readonly string[]).includes(extension)
    ? 'video'
    : 'audio';
}

export function isRecognized(file: File): boolean {
  if (file.type.startsWith('audio/') || file.type.startsWith('video/')) return true;
  return (ACCEPTED_EXTENSIONS as readonly string[]).includes(extensionOf(file.name));
}

/** Export targets offered for the cleaned result. */
export interface ExportFormat {
  id: string;
  label: string;
  extension: string;
  mimeType: string;
  /** Needs the 32 MB ffmpeg core downloaded first. */
  needsFfmpeg: boolean;
  /** Only meaningful when the source was a video. */
  videoOnly?: boolean;
  description: string;
}

export const EXPORT_FORMATS: ExportFormat[] = [
  {
    id: 'wav16',
    label: 'WAV · 16-bit',
    extension: 'wav',
    mimeType: 'audio/wav',
    needsFfmpeg: false,
    description: 'Lossless, universally accepted, written instantly.',
  },
  {
    id: 'wav24',
    label: 'WAV · 24-bit',
    extension: 'wav',
    mimeType: 'audio/wav',
    needsFfmpeg: false,
    description: 'Lossless with extra headroom for further editing.',
  },
  {
    id: 'mp3-192',
    label: 'MP3 · 192 kbps',
    extension: 'mp3',
    mimeType: 'audio/mpeg',
    needsFfmpeg: false,
    description: 'Small and portable. Encoded in pure JS, no extra download.',
  },
  {
    id: 'mp3-320',
    label: 'MP3 · 320 kbps',
    extension: 'mp3',
    mimeType: 'audio/mpeg',
    needsFfmpeg: false,
    description: 'The highest MP3 bit rate, for minimal added loss.',
  },
  {
    id: 'm4a',
    label: 'M4A · AAC 192 kbps',
    extension: 'm4a',
    mimeType: 'audio/mp4',
    needsFfmpeg: true,
    description: 'Better than MP3 at the same size. Needs the video engine.',
  },
  {
    id: 'video',
    label: 'Original video, cleaned audio',
    extension: 'mp4',
    mimeType: 'video/mp4',
    needsFfmpeg: true,
    videoOnly: true,
    description: 'Video stream copied untouched, only the audio replaced.',
  },
];

export function formatsFor(kind: MediaKind): ExportFormat[] {
  return EXPORT_FORMATS.filter((format) => !format.videoOnly || kind === 'video');
}

export function formatById(id: string): ExportFormat {
  const found = EXPORT_FORMATS.find((format) => format.id === id);
  if (!found) throw new Error(`unknown export format: ${id}`);
  return found;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(secs)}`
    : `${minutes}:${pad(secs)}`;
}
