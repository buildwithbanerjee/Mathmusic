# Mathmusic

**A browser-native mathematical music studio.** Turn sound into inspectable mathematical representations, and turn mathematical expressions into sound.

> No backend. No accounts. No cloud processing. Your browser is the studio.

## First build

- Import short audio clips locally (10 MB / 15 seconds limit).
- Export an **Exact** .mathmusic file containing browser-decoded Float32 PCM samples.
- Export an **Expression** .mathmusic file containing dominant Fourier partials.
- Open a .mathmusic file and reconstruct its sound in the browser.
- Compose sounds visually from layered sine oscillators.
- Use the safe equation editor for sums of A*sin(2*pi*f*t) terms.
- Preview audio, export WAV and inspect expression partials.

## Fidelity

Exact mode preserves the PCM samples returned by the browser audio decoder. It does not preserve the original MP3/AAC container bytes. Expression mode is a lossy spectral approximation by design. See [docs/FORMAT.md](docs/FORMAT.md).

## Run locally

```bash
npm install
npm run dev
npm run build
```


## GitHub Pages

The Actions workflow builds the Vite app and deploys dist/ to GitHub Pages on pushes to main. In repository settings, set **Pages → Build and deployment → Source: GitHub Actions** if it is not already selected.

The Vite base path is configured for this repository at /Mathmusic/.

## Privacy

All audio decoding, analysis, synthesis, conversion and reconstruction run in the browser. The static host serves application assets only. Imported audio and projects are not uploaded. No account, analytics, remote API or cloud storage is required. The application uses system fonts and does not need third-party runtime services.
