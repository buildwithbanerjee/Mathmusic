# Mathmusic

A browser-native mathematical music studio.

Mathmusic turns audio into inspectable mathematical representations and turns mathematical expressions into sound. Audio processing is designed to run locally in the user's browser.

## Product principles

- **No backend:** no application server, accounts, cloud projects, or server-side audio processing.
- **Local-first:** imported audio stays in the browser.
- **Two representations:** Exact (sample-preserving) and Expression (editable approximation).
- **Two creative workflows:** visual composition and a mathematical expression editor.
- **Two playback experiences:** a simple player and an advanced analysis laboratory.
- **Portable projects:** share work as `.mathmusic` files.

## Development

The initial implementation is being built as a static TypeScript application suitable for GitHub Pages. See the project source and documentation as they land.

## Privacy

The application must not upload user audio or project contents. Static hosting is used only to deliver the application itself.
