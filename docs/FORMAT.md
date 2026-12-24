# Mathmusic file format v1

A `.mathmusic` file is UTF-8 JSON with the top-level fields `format`, `version`, `title`, `createdAt`, and `representation`.

## Exact representation

The Exact representation stores the decoded browser PCM as base64-encoded IEEE-754 Float32 channel data. It preserves the samples produced by the browser's audio decoder, not the original compressed file bytes. This is sample-exact relative to that decoded buffer. It is intentionally not a claim of lossless recovery of an MP3/AAC source.

Fields:
- `kind`: `exact`
- `sampleRate`: samples per second
- `channels`: channel count
- `frames`: samples per channel
- `pcm`: one base64 Float32Array per channel

## Expression representation

The Expression representation stores a time sequence of dominant sinusoidal partials derived from windowed FFT analysis. Each partial has frequency (Hz), amplitude, and phase (radians). It is a compact, editable approximation and is not expected to recreate arbitrary source audio perfectly.

Fields:
- `kind`: `expression`
- `sampleRate`: target reconstruction sample rate
- `duration`: seconds
- `frameSize`: analysis hop size
- `frames`: time-stamped arrays of partials

## Security and compatibility

The decoder validates the format and version before interpreting data. The equation editor accepts a deliberately small grammar and never evaluates arbitrary JavaScript. Future versions must remain explicit about compatibility and reconstruction quality.
