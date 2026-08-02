# Video Trimmer

A simple Electron desktop app to trim video clips and reduce file size, powered by FFmpeg.

## Features
- Pick a video file (click or drag-and-drop)
- Preview it and set a start/end time to trim
- Three export modes:
  - **Fast cut** — no re-encode, keeps original quality/size, near-instant
  - **Quality level (CRF)** — pick a quality/size tradeoff with a slider
  - **Exact target size** — enter a size in MB (e.g. 10) and it encodes to hit that size
- Progress bar during export, with a live warning if a target size implies very low bitrate

## Setup

Requires [Node.js](https://nodejs.org) (v18+) installed.

```bash
cd video-trimmer
npm install
npm start
```

That's it — `ffmpeg-static` downloads a prebuilt FFmpeg binary automatically during `npm install`, so users of your built app won't need FFmpeg installed separately.

## Building distributable apps

To build a `.dmg` for Mac (must be run on a Mac):
```bash
npm run build:mac
```

To build a `.exe`/installer for Windows (must be run on Windows, or via CI):
```bash
npm run build:win
```

Output goes to the `dist/` folder.

> Tip: If you want to build both Mac and Windows versions from a single machine, use a CI service like GitHub Actions with a build matrix (`macos-latest` and `windows-latest` runners), since electron-builder can't cross-compile Mac targets from Windows/Linux.

## How it works

- `main.js` — Electron's main process. Handles native file dialogs and runs FFmpeg commands via `fluent-ffmpeg`.
- `preload.js` — Securely exposes a small API (`window.api`) to the UI without giving it full Node access.
- `index.html` / `style.css` / `renderer.js` — The UI: file picker, trim controls, quality slider, export button.

### Trimming
Uses `ffmpeg -ss <start> -t <duration> -c copy` for fast, lossless cuts (near-instant, snaps to keyframes).

### Size reduction — CRF mode
Re-encodes with H.264 (`libx264`) using a CRF (Constant Rate Factor) value:
- Lower CRF (18-22) = higher quality, larger file
- Higher CRF (28-32) = smaller file, lower quality
- 23 is FFmpeg's default "visually lossless" middle ground

CRF doesn't target an exact file size — it targets a quality level, and the resulting size varies with content.

### Size reduction — exact target size mode
This uses **two-pass encoding** to hit a specific file size:
1. Calculates the video bitrate needed: `(target_MB * 8192) / duration_seconds`, minus what audio will use, minus a small overhead margin
2. **Pass 1** analyzes the clip's complexity at that bitrate (output discarded)
3. **Pass 2** does the real encode using pass 1's analysis, which keeps the actual output size close to the target (typically within a few percent)

If the target size is very aggressive relative to the clip's length (e.g. 5MB for a 2-minute clip), the app automatically drops audio bitrate to make more room for video, and the UI shows a live warning about expected quality before you export.

## Next steps you might want to add
- A visual dual-handle trim slider synced to the video's timeline (instead of number inputs)
- Batch processing (multiple files at once)
- Target file size mode (e.g., "make this under 25MB" — calculates required bitrate automatically)
- Export format options (webm, mov, gif)
