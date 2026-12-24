import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  analyseExpression, createExactFile, createExpressionFromComponents,
  createToneBuffer, decodeMathMusic, schedulePlaybackEnvelope, schedulePlaybackFadeOut,
  envelopeAt, noteNameToFrequency, chordFrequencies,
} from './audio';
import { parseMathMusic } from './format';

class TestAudioBuffer {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly duration: number;
  private readonly channels: Float32Array[];

  constructor(channels: number, length: number, sampleRate: number) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
    this.channels = Array.from({ length: channels }, () => new Float32Array(length));
  }

  getChannelData(channel: number) { return this.channels[channel]; }
  copyToChannel(source: Float32Array, channel: number) { this.channels[channel].set(source); }
}

class TestAudioContext {
  createBuffer(channels: number, length: number, sampleRate: number) {
    return new TestAudioBuffer(channels, length, sampleRate) as unknown as AudioBuffer;
  }
  async close() {}
}

function makeBuffer(sampleRate: number, length: number, render: (time: number) => number) {
  const buffer = new TestAudioBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = render(i / sampleRate);
  return buffer as unknown as AudioBuffer;
}

beforeEach(() => {
  vi.stubGlobal('AudioContext', TestAudioContext as unknown as typeof AudioContext);

});

describe('Phase 1 audio regressions', () => {
  it('keeps oscillator phase continuous between generated expression frames', () => {
    const sampleRate = 44100;
    const components = [{ frequency: 437.25, amplitude: 0.4, phase: 0.37 }];
    const file = createExpressionFromComponents('phase', 0.2, components);
    const track = file.representation;
    expect(track.kind).toBe('expression');
    if (track.kind !== 'expression') throw new Error('Expected expression track');
    const second = track.frames[1];
    expect(second.partials[0].phase).toBeCloseTo(
      components[0].phase + 2 * Math.PI * components[0].frequency * second.time, 8,
    );
    const decoded = decodeMathMusic(file).getChannelData(0);
    const expected = createToneBuffer(sampleRate, 0.2, components).getChannelData(0);
    let maxError = 0;
    for (let i = 0; i < expected.length; i++) maxError = Math.max(maxError, Math.abs(decoded[i] - expected[i]));
    expect(maxError).toBeLessThan(0.0001);
  });

  it('normalizes overlap-add by the sum of windows', () => {
    const sampleRate = 44100;
    const component = [{ frequency: 523.25, amplitude: 0.35, phase: 0.2 }];
    const file = createExpressionFromComponents('overlap', 0.2, component);
    const actual = decodeMathMusic(file).getChannelData(0);
    const expected = createToneBuffer(sampleRate, 0.2, component).getChannelData(0);
    let error = 0;
    let count = 0;
    for (let i = 0; i < actual.length; i++) {
      error += Math.abs(actual[i] - expected[i]);
      count++;
    }
    expect(error / count).toBeLessThan(0.00001);
  });

  it('preserves low-level tone amplitude without tanh compression', () => {
    const buffer = createToneBuffer(8000, 0.1, [{ frequency: 440, amplitude: 0.3, phase: 0 }]);
    const data = buffer.getChannelData(0);
    const peak = Math.max(...Array.from(data, Math.abs));
    expect(peak).toBeCloseTo(0.3 / Math.sqrt(2), 3);
  });

  it('scales a composite only when its peak exceeds one', () => {
    const buffer = createToneBuffer(8000, 0.1, [
      { frequency: 440, amplitude: 0.9, phase: 0 },
      { frequency: 440, amplitude: 0.9, phase: 0 },
    ]);
    const peak = Math.max(...Array.from(buffer.getChannelData(0), Math.abs));
    expect(peak).toBeCloseTo(1 / Math.sqrt(2), 5);
  });

  it('estimates off-bin frequency, amplitude and phase from a Hann-windowed peak', () => {
    const sampleRate = 44100;
    const frequency = 440.5, amplitude = 0.7, phase = 0.31;
    const buffer = makeBuffer(sampleRate, 8192, time => amplitude * Math.sin(2 * Math.PI * frequency * time + phase));
    const file = analyseExpression(buffer, 'analysis');
    if (file.representation.kind !== 'expression') throw new Error('Expected expression track');
    const peak = file.representation.frames[0].partials.sort((a, b) => b.amplitude - a.amplitude)[0];
    expect(peak.frequency).toBeCloseTo(frequency, 0);
    expect(peak.amplitude).toBeCloseTo(amplitude, 1);

    // The requested phase convention is atan2(imaginary, real) + PI/2
    // for the selected FFT bin. Compare against a direct DFT of that bin.
    const size = 2048;
    const bin = Math.round(peak.frequency * size / sampleRate);
    let real = 0, imaginary = 0;
    for (let i = 0; i < size; i++) {
      const window = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1));
      const sample = amplitude * Math.sin(2 * Math.PI * frequency * i / sampleRate + phase) * window;
      const angle = 2 * Math.PI * bin * i / size;
      real += sample * Math.cos(angle);
      imaginary -= sample * Math.sin(angle);
    }
    expect(peak.phase).toBeCloseTo(Math.atan2(imaginary, real) + Math.PI / 2, 5);
  });


  it('schedules a 30 ms fade-in and fade-out envelope', () => {
    const calls: Array<[string, number, number?]> = [];
    const param = {
      setValueAtTime: (value: number, time: number) => calls.push(['set', value, time]),
      linearRampToValueAtTime: (value: number, time: number) => calls.push(['ramp', value, time]),
      cancelScheduledValues: (time: number) => calls.push(['cancel', time]),
    } as unknown as AudioParam;
    schedulePlaybackEnvelope(param, 2, 1);
    expect(calls).toEqual([
      ['set', 0, 2], ['ramp', 1, 2.03],
      ['set', 1, 2.97], ['ramp', 0, 3],
    ]);
  });

  it('fades a stopped source to silence over 30 ms', () => {
    const calls: Array<[string, number, number?]> = [];
    const param = {
      setValueAtTime: (value: number, time: number) => calls.push(['set', value, time]),
      linearRampToValueAtTime: (value: number, time: number) => calls.push(['ramp', value, time]),
      cancelScheduledValues: (time: number) => calls.push(['cancel', time]),
    } as unknown as AudioParam;
    schedulePlaybackFadeOut(param, 5, 0.6);
    expect(calls).toEqual([['cancel', 5], ['set', 0.6, 5], ['ramp', 0, 5.03]]);
  });

  it('round-trips exact PCM through version 2 and still accepts version 1', () => {
    const source = makeBuffer(16000, 512, time => 0.6 * Math.sin(2 * Math.PI * 330 * time));
    const created = createExactFile('round trip', source);
    expect(created.version).toBe(2);
    const reopened = parseMathMusic(JSON.stringify(created));
    const decoded = decodeMathMusic(reopened).getChannelData(0);
    const original = source.getChannelData(0);
    expect(decoded).toEqual(original);

    const legacy = { ...created, version: 1 as const };
    expect(parseMathMusic(JSON.stringify(legacy)).version).toBe(1);
  });

  it('round-trips a rendered expression project within a small tolerance', () => {
    const components = [{ frequency: 440, amplitude: 0.25, phase: 0.4 }];
    const original = createToneBuffer(44100, 0.18, components).getChannelData(0);
    const saved = createExpressionFromComponents('expression round trip', 0.18, components);
    const reopened = parseMathMusic(JSON.stringify(saved));
    const decoded = decodeMathMusic(reopened).getChannelData(0);
    let maxError = 0;
    for (let i = 10; i < original.length - 10; i++) maxError = Math.max(maxError, Math.abs(original[i] - decoded[i]));
    expect(maxError).toBeLessThan(0.0001);
  });
  it('renders all four oscillator waveforms and applies ADSR controls', () => {
    const base = { frequency: 440, amplitude: 0.4, phase: 0, pan: 0, envelope: { attack: 0, decay: 0, sustain: 1, release: 0 } };
    const sine = createToneBuffer(8000, 0.1, [{ ...base, waveform: 'sine' }]);
    const square = createToneBuffer(8000, 0.1, [{ ...base, waveform: 'square' }]);
    const saw = createToneBuffer(8000, 0.1, [{ ...base, waveform: 'sawtooth' }]);
    const triangle = createToneBuffer(8000, 0.1, [{ ...base, waveform: 'triangle' }]);
    expect(square.getChannelData(0)).not.toEqual(sine.getChannelData(0));
    expect(saw.getChannelData(0)).not.toEqual(triangle.getChannelData(0));
    expect(envelopeAt(0.01, 1, { attack: 0.1, decay: 0.2, sustain: 0.5, release: 0.1 })).toBeCloseTo(0.1);
    expect(envelopeAt(0.95, 1, { attack: 0.1, decay: 0.2, sustain: 0.5, release: 0.1 })).toBeCloseTo(0.25);
  });

  it('pans oscillators to the requested stereo side', () => {
    const common = { frequency: 440, amplitude: 0.4, phase: 0, waveform: 'sine' as const, envelope: { attack: 0, decay: 0, sustain: 1, release: 0 } };
    const left = createToneBuffer(8000, 0.1, [{ ...common, pan: -1 }]);
    const right = createToneBuffer(8000, 0.1, [{ ...common, pan: 1 }]);
    expect(Math.max(...Array.from(left.getChannelData(0), Math.abs))).toBeGreaterThan(0.3);
    expect(Math.max(...Array.from(left.getChannelData(1), Math.abs))).toBeLessThan(1e-6);
    expect(Math.max(...Array.from(right.getChannelData(0), Math.abs))).toBeLessThan(1e-6);
    expect(Math.max(...Array.from(right.getChannelData(1), Math.abs))).toBeGreaterThan(0.3);
  });

  it('converts note names and builds major/minor chord intervals', () => {
    expect(noteNameToFrequency('A4')).toBeCloseTo(440);
    expect(noteNameToFrequency('C4')).toBeCloseTo(261.6256, 2);
    expect(noteNameToFrequency('H4')).toBeNull();
    const major = chordFrequencies('C4', 'major');
    const minor = chordFrequencies('C4', 'minor');
    expect(major).toHaveLength(3);
    expect(major[1] / major[0]).toBeCloseTo(2 ** (4 / 12));
    expect(minor[1] / minor[0]).toBeCloseTo(2 ** (3 / 12));
  });

  it('round-trips waveform, ADSR and stereo pan in an expression project', () => {
    const component = [{ frequency: 440, amplitude: 0.25, phase: 0.2, waveform: 'triangle' as const, pan: -0.7, envelope: { attack: 0.01, decay: 0.03, sustain: 0.6, release: 0.04 } }];
    const saved = createExpressionFromComponents('extended expression', 0.2, component);
    const reopened = decodeMathMusic(parseMathMusic(JSON.stringify(saved)));
    expect(reopened.numberOfChannels).toBe(2);
    const left = reopened.getChannelData(0), right = reopened.getChannelData(1);
    expect(Math.max(...Array.from(left, Math.abs))).toBeGreaterThan(Math.max(...Array.from(right, Math.abs)));
  });

});
