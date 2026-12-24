export type ExactTrack = {
  kind: 'exact';
  sampleRate: number;
  channels: number;
  frames: number;
  pcm: string[];
};

export type Waveform = 'sine' | 'square' | 'sawtooth' | 'triangle';
export type Envelope = { attack: number; decay: number; sustain: number; release: number };
export const DEFAULT_ENVELOPE: Envelope = { attack: 0.02, decay: 0.08, sustain: 0.75, release: 0.12 };
export type Partial = { frequency: number; amplitude: number; phase: number; waveform?: Waveform; envelope?: Envelope; pan?: number };
export type ExpressionFrame = { time: number; partials: Partial[] };
export type ExpressionTrack = {
  kind: 'expression';
  sampleRate: number;
  duration: number;
  frameSize: number;
  frames: ExpressionFrame[];
};

export type MathMusicFile = {
  format: 'MATHMUSIC';
  version: 1 | 2;
  title: string;
  createdAt: string;
  representation: ExactTrack | ExpressionTrack;
};

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function encodeChannel(channel: Float32Array): string {
  const copy = new Float32Array(channel);
  return toBase64(new Uint8Array(copy.buffer));
}

export function decodeChannel(value: string): Float32Array {
  const bytes = fromBase64(value);
  const aligned = bytes.byteOffset % 4 === 0
    ? bytes
    : new Uint8Array(bytes);
  return new Float32Array(aligned.buffer, aligned.byteOffset, Math.floor(aligned.byteLength / 4));
}

export function downloadMathMusic(file: MathMusicFile) {
  const blob = new Blob([JSON.stringify(file)], { type: 'application/vnd.mathmusic+json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${safeName(file.title)}.mathmusic`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function safeName(value: string) {
  return value.trim().replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '') || 'untitled';
}

export function parseMathMusic(text: string): MathMusicFile {
  const parsed = JSON.parse(text) as MathMusicFile;
  if (parsed.format !== 'MATHMUSIC' || (parsed.version !== 1 && parsed.version !== 2) || !parsed.representation) {
    throw new Error('This is not a supported Mathmusic file.');
  }
  if (parsed.representation.kind !== 'exact' && parsed.representation.kind !== 'expression') {
    throw new Error('Unknown mathematical representation.');
  }
  return parsed;
}