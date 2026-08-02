const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const ffmpegPath = require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
const ffmpeg = require('fluent-ffmpeg');

ffmpeg.setFfmpegPath(ffmpegPath);

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 700,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile('index.html');
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});


ipcMain.handle('select-file', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [{ name: 'Videos', extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm'] }]
  });
  if (canceled || filePaths.length === 0) return null;
  return filePaths[0];
});

// Ask where to save the output file
ipcMain.handle('select-save-path', async (event, defaultName) => {
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    defaultPath: defaultName || 'output.mp4',
    filters: [{ name: 'MP4 Video', extensions: ['mp4'] }]
  });
  if (canceled || !filePath) return null;
  return filePath;
});

// Get basic metadata (duration) for a video so the UI can build the trim slider
ipcMain.handle('get-metadata', async (event, inputPath) => {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(inputPath, (err, data) => {
      if (err) return reject(err);
      resolve({
        duration: data.format.duration,
        sizeBytes: data.format.size
      });
    });
  });
});

// Trim (and optionally re-encode to reduce size) a video
// mode: 'copy' (fast, no re-encode) | 'crf' (quality-based) | 'targetSize' (hit an exact MB target)
ipcMain.handle('process-video', async (event, params) => {
  const { input, output, start, duration, mode, crf, targetSizeMB } = params;

  if (mode === 'targetSize') {
    return runTargetSizeEncode(event, { input, output, start, duration, targetSizeMB });
  }
  return runSinglePassEncode(event, { input, output, start, duration, mode, crf });
});

function runSinglePassEncode(event, { input, output, start, duration, mode, crf }) {
  return new Promise((resolve, reject) => {
    let command = ffmpeg(input)
      .setStartTime(start)
      .setDuration(duration)
      .output(output);

    if (mode === 'crf') {
      command = command
        .videoCodec('libx264')
        .outputOptions([`-crf ${crf}`, '-preset veryfast'])
        .audioCodec('aac')
        .audioBitrate('128k');
    } else {
      // Fast path: no re-encode, just cut on keyframes (near-instant)
      command = command.outputOptions(['-c copy']);
    }

    command
      .on('progress', (p) => event.sender.send('process-progress', p.percent || 0))
      .on('end', () => {
        const stats = fs.statSync(output);
        resolve({ path: output, sizeBytes: stats.size });
      })
      .on('error', (err) => reject(err.message))
      .run();
  });
}

// Two-pass encode targeting an exact output file size.
// Two-pass is used because a single bitrate pass can overshoot/undershoot by 10-20%;
// pass 1 analyzes the content, pass 2 encodes using that analysis to hit the bitrate accurately.
async function runTargetSizeEncode(event, { input, output, start, duration, targetSizeMB }) {
  const AUDIO_KBPS = 128;
  const MIN_VIDEO_KBPS = 100; // below this, quality degrades too much to be useful

  // Bits available for the whole clip = target size in bits, minus a small safety margin
  // (container/muxing overhead), minus what audio will consume.
  const targetBits = targetSizeMB * 8 * 1024 * 1024 * 0.98; // 2% overhead margin
  const audioBits = AUDIO_KBPS * 1000 * duration;
  let videoKbps = Math.floor((targetBits - audioBits) / duration / 1000);

  let audioKbps = AUDIO_KBPS;
  if (videoKbps < MIN_VIDEO_KBPS) {
    // Target is very aggressive — drop audio bitrate too, and floor video bitrate
    audioKbps = 64;
    const recalcAudioBits = audioKbps * 1000 * duration;
    videoKbps = Math.max(MIN_VIDEO_KBPS, Math.floor((targetBits - recalcAudioBits) / duration / 1000));
  }

  const passLogPath = path.join(app.getPath('temp'), `ffmpeg-2pass-${Date.now()}`);
  const nullOutput = process.platform === 'win32' ? 'NUL' : '/dev/null';

  // Pass 1: analyze only, discard video output
  await new Promise((resolve, reject) => {
    ffmpeg(input)
      .setStartTime(start)
      .setDuration(duration)
      .videoCodec('libx264')
      .outputOptions([
        `-b:v ${videoKbps}k`,
        '-pass 1',
        `-passlogfile ${passLogPath}`,
        '-preset veryfast',
        '-an',
        '-f mp4'
      ])
      .output(nullOutput)
      .on('progress', (p) => event.sender.send('process-progress', (p.percent || 0) * 0.5))
      .on('end', resolve)
      .on('error', (err) => reject(err.message))
      .run();
  });

  // Pass 2: actual encode using the bitrate analysis from pass 1
  const result = await new Promise((resolve, reject) => {
    ffmpeg(input)
      .setStartTime(start)
      .setDuration(duration)
      .videoCodec('libx264')
      .outputOptions([
        `-b:v ${videoKbps}k`,
        '-pass 2',
        `-passlogfile ${passLogPath}`,
        '-preset veryfast'
      ])
      .audioCodec('aac')
      .audioBitrate(`${audioKbps}k`)
      .output(output)
      .on('progress', (p) => event.sender.send('process-progress', 50 + (p.percent || 0) * 0.5))
      .on('end', () => {
        const stats = fs.statSync(output);
        resolve({ path: output, sizeBytes: stats.size, videoKbps, audioKbps });
      })
      .on('error', (err) => reject(err.message))
      .run();
  });

  // Clean up the pass-log temp files ffmpeg leaves behind
  try {
    for (const f of fs.readdirSync(app.getPath('temp'))) {
      if (f.startsWith(path.basename(passLogPath))) {
        fs.unlinkSync(path.join(app.getPath('temp'), f));
      }
    }
  } catch (e) { /* non-critical cleanup, ignore failures */ }

  return result;
}
