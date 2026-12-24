import type { ExactTrack, ExpressionTrack, MathMusicFile, Partial, Waveform, Envelope } from './format';
import { DEFAULT_ENVELOPE } from './format';
import { encodeChannel, decodeChannel } from './format';

export const MAX_SECONDS = 15;
export const MAX_BYTES = 10 * 1024 * 1024;
export const OUTPUT_RATE = 44100;

export function schedulePlaybackEnvelope(param: AudioParam, now: number, duration: number, fadeSeconds = 0.03) {
  const fade = Math.min(fadeSeconds, duration / 2);
  param.setValueAtTime(0, now);
  param.linearRampToValueAtTime(1, now + fade);
  param.setValueAtTime(1, now + duration - fade);
  param.linearRampToValueAtTime(0, now + duration);
}

export function schedulePlaybackFadeOut(param: AudioParam, now: number, currentValue: number, fadeSeconds = 0.03) {
  param.cancelScheduledValues(now);
  param.setValueAtTime(currentValue, now);
  param.linearRampToValueAtTime(0, now + fadeSeconds);
}

export function createExactFile(title: string, buffer: AudioBuffer): MathMusicFile {
  const pcm = Array.from({ length: buffer.numberOfChannels }, (_, channel) =>
    encodeChannel(buffer.getChannelData(channel)));
  const representation: ExactTrack = {
    kind: 'exact', sampleRate: buffer.sampleRate,
    channels: buffer.numberOfChannels, frames: buffer.length, pcm,
  };
  return { format: 'MATHMUSIC', version: 2, title, createdAt: new Date().toISOString(), representation };
}

function fft(real: Float32Array, imag: Float32Array) {
  const n = real.length;
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imag[i], imag[j]] = [imag[j], imag[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = -2 * Math.PI / len;
    const wLenR = Math.cos(angle), wLenI = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wr = 1, wi = 0;
      for (let k = 0; k < len / 2; k++) {
        const uR = real[i + k], uI = imag[i + k];
        const vR = real[i + k + len / 2] * wr - imag[i + k + len / 2] * wi;
        const vI = real[i + k + len / 2] * wi + imag[i + k + len / 2] * wr;
        real[i + k] = uR + vR; imag[i + k] = uI + vI;
        real[i + k + len / 2] = uR - vR; imag[i + k + len / 2] = uI - vI;
        const next = wr * wLenR - wi * wLenI;
        wi = wr * wLenI + wi * wLenR; wr = next;
      }
    }
  }
}

function magnitudeAt(real: Float32Array, imag: Float32Array, bin: number) {
  return Math.hypot(real[bin], imag[bin]);
}

export function analyseExpression(buffer: AudioBuffer, title: string): MathMusicFile {
  const mono = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) mono[i] += data[i] / buffer.numberOfChannels;
  }
  const size = 2048, hop = 1024, frames: ExpressionTrack['frames'] = [];
  for (let start = 0; start < mono.length; start += hop) {
    const real = new Float32Array(size), imag = new Float32Array(size);
    for (let i = 0; i < size; i++) {
      const sample = mono[start + i] ?? 0;
      const window = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1));
      real[i] = sample * window;
    }
    fft(real, imag);
    const candidates: Partial[] = [];
    for (let bin = 2; bin < size / 2 - 1; bin++) {
      const magnitude = magnitudeAt(real, imag, bin);
      if (magnitude < 0.0008) continue;
      const left = magnitudeAt(real, imag, bin - 1);
      const right = magnitudeAt(real, imag, bin + 1);
      if (magnitude < left || magnitude < right) continue;

      // Interpolate the peak in log-magnitude space. This estimates a
      // fractional FFT bin and its magnitude without adding a heavy transform.
      const logLeft = Math.log(Math.max(left, 1e-12));
      const logPeak = Math.log(Math.max(magnitude, 1e-12));
      const logRight = Math.log(Math.max(right, 1e-12));
      const denominator = logLeft - 2 * logPeak + logRight;
      const offset = Math.abs(denominator) > 1e-12
        ? Math.max(-0.5, Math.min(0.5, 0.5 * (logLeft - logRight) / denominator))
        : 0;
      const interpolatedMagnitude = Math.exp(logPeak - 0.25 * (logLeft - logRight) * offset);

      candidates.push({
        frequency: (bin + offset) * buffer.sampleRate / size,
        amplitude: 4 * interpolatedMagnitude / size,
        phase: Math.atan2(imag[bin], real[bin]) + Math.PI / 2,
      });
    }
    candidates.sort((a, b) => b.amplitude - a.amplitude);
    frames.push({ time: start / buffer.sampleRate, partials: candidates.slice(0, 28) });
  }
  const representation: ExpressionTrack = {
    kind: 'expression', sampleRate: buffer.sampleRate,
    duration: buffer.duration, frameSize: hop, frames,
  };
  return { format: 'MATHMUSIC', version: 2, title, createdAt: new Date().toISOString(), representation };
}

function oscillatorSample(phase: number, waveform: Waveform = 'sine') {
  const cycle = ((phase / (2 * Math.PI)) % 1 + 1) % 1;
  if (waveform === 'square') return cycle < 0.5 ? 1 : -1;
  if (waveform === 'sawtooth') return 2 * cycle - 1;
  if (waveform === 'triangle') return 1 - 4 * Math.abs(cycle - 0.5);
  return Math.sin(phase);
}

export function envelopeAt(time: number, duration: number, envelope: Envelope = DEFAULT_ENVELOPE) {
  const attack = Math.max(0, envelope.attack), decay = Math.max(0, envelope.decay);
  const release = Math.max(0, Math.min(duration, envelope.release));
  const sustain = Math.max(0, Math.min(1, envelope.sustain));
  if (attack > 0 && time < attack) return time / attack;
  if (decay > 0 && time < attack + decay) return 1 - (1 - sustain) * ((time - attack) / decay);
  if (release > 0 && time > duration - release) return sustain * Math.max(0, (duration - time) / release);
  return sustain;
}

export function noteNameToFrequency(note: string): number | null {
  const match = note.trim().match(/^([A-Ga-g])([#b]?)(-?\\d)$/);
  if (!match) return null;
  const semitones: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let midi = (Number(match[3]) + 1) * 12 + semitones[match[1].toUpperCase()];
  if (match[2] === '#') midi++;
  if (match[2] === 'b') midi--;
  return 440 * 2 ** ((midi - 69) / 12);
}

export function chordFrequencies(root: string, quality: 'major' | 'minor' | 'diminished' | 'augmented' = 'major') {
  const frequency = noteNameToFrequency(root);
  if (frequency === null) return [];
  const intervals = quality === 'minor' ? [0, 3, 7]
    : quality === 'diminished' ? [0, 3, 6]
    : quality === 'augmented' ? [0, 4, 8] : [0, 4, 7];
  return intervals.map(interval => frequency * 2 ** (interval / 12));
}

function panGains(pan = 0): [number, number] {
  const angle = (Math.max(-1, Math.min(1, pan)) + 1) * Math.PI / 4;
  return [Math.cos(angle), Math.sin(angle)];
}

export function decodeMathMusic(file: MathMusicFile): AudioBuffer {
  const context = new AudioContext();
  const track = file.representation;
  if (track.kind === 'exact') {
    const channels = track.pcm.map(decodeChannel);
    const output = context.createBuffer(track.channels, track.frames, track.sampleRate);
    channels.forEach((channel, index) => output.copyToChannel(channel, index));
    void context.close();
    return output;
  }
  const output = context.createBuffer(2, Math.ceil(track.duration * track.sampleRate), track.sampleRate);
  const left = output.getChannelData(0), right = output.getChannelData(1);
  const hop = track.frameSize, frameLength = hop * 2;
  const weight = new Float32Array(left.length);
  for (const frame of track.frames) {
    const start = Math.round(frame.time * track.sampleRate);
    for (let i = 0; i < frameLength && start + i < left.length; i++) {
      const window = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / frameLength);
      const absoluteTime = (start + i) / track.sampleRate;
      let l = 0, r = 0;
      for (const partial of frame.partials) {
        const phase = 2 * Math.PI * partial.frequency * i / track.sampleRate + partial.phase;
        const duration = partial.envelope ? track.duration : track.duration;
        const env = envelopeAt(absoluteTime, duration, partial.envelope ?? DEFAULT_ENVELOPE);
        const sample = partial.amplitude * env * oscillatorSample(phase, partial.waveform);
        const [lg, rg] = panGains(partial.pan);
        l += sample * lg; r += sample * rg;
      }
      left[start + i] += l * window;
      right[start + i] += r * window;
      weight[start + i] += window;
    }
  }
  for (let i = 0; i < left.length; i++) {
    if (weight[i] > 1e-8) { left[i] /= weight[i]; right[i] /= weight[i]; }
  }
  void context.close();
  return output;
}

export function createToneBuffer(
  sampleRate: number, duration: number,
  components: Array<Partial>,
): AudioBuffer {
  const context = new AudioContext();
  const buffer = context.createBuffer(2, Math.floor(sampleRate * duration), sampleRate);
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
  let peak = 0;
  for (let i = 0; i < left.length; i++) {
    const t = i / sampleRate;
    for (const component of components) {
      const phase = 2 * Math.PI * component.frequency * t + component.phase;
      const env = envelopeAt(t, duration, component.envelope ?? DEFAULT_ENVELOPE);
      const sample = component.amplitude * env * oscillatorSample(phase, component.waveform);
      const [lg, rg] = panGains(component.pan);
      left[i] += sample * lg; right[i] += sample * rg;
    }
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  if (peak > 1) {
    const scale = 1 / peak;
    for (let i = 0; i < left.length; i++) { left[i] *= scale; right[i] *= scale; }
  }
  void context.close();
  return buffer;
}

export function createExpressionFromComponents(
  title: string, duration: number, components: Partial[],
): MathMusicFile {
  const frames: ExpressionTrack['frames'] = [];
  const frameSize = 1024;
  for (let time = 0; time < duration; time += frameSize / OUTPUT_RATE) {
    frames.push({
      time,
      partials: components.map(p => ({
        ...p,
        waveform: p.waveform ?? 'sine',
        envelope: p.envelope ?? { ...DEFAULT_ENVELOPE },
        pan: p.pan ?? 0,
        phase: p.phase + 2 * Math.PI * p.frequency * time,
      })),
    });
  }
  return {
    format: 'MATHMUSIC', version: 2, title, createdAt: new Date().toISOString(),
    representation: { kind: 'expression', sampleRate: OUTPUT_RATE, duration, frameSize, frames },
  };
}

export async function decodeAudioFile(file: File): Promise<AudioBuffer> {
  if (file.size > MAX_BYTES) throw new Error('File exceeds the 10 MB upload limit.');
  const context = new AudioContext();
  try {
    const buffer = await context.decodeAudioData(await file.arrayBuffer());
    if (buffer.duration > MAX_SECONDS) throw new Error('Audio must be 15 seconds or shorter.');
    return buffer;
  } finally {
    await context.close();
  }
}

export function bufferToWav(buffer: AudioBuffer): Blob {
  const channels = buffer.numberOfChannels, frames = buffer.length;
  const bytes = new ArrayBuffer(44 + frames * channels * 2);
  const view = new DataView(bytes);
  const write = (offset: number, value: string) => [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  write(0, 'RIFF'); view.setUint32(4, 36 + frames * channels * 2, true); write(8, 'WAVE');
  write(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, channels, true); view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true); view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true); write(36, 'data'); view.setUint32(40, frames * channels * 2, true);
  let offset = 44;
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels; c++) {
    const sample = Math.max(-1, Math.min(1, buffer.getChannelData(c)[i]));
    view.setInt16(offset, sample < 0 ? sample * 32768 : sample * 32767, true); offset += 2;
  }
  return new Blob([bytes], { type: 'audio/wav' });
}
