let currentFilePath = null;
let currentDuration = 0;

const dropZone = document.getElementById('dropZone');
const dropText = document.getElementById('dropText');
const preview = document.getElementById('preview');
const controls = document.getElementById('controls');
const startTime = document.getElementById('startTime');
const endTime = document.getElementById('endTime');
const durationLabel = document.getElementById('durationLabel');
const modeSelect = document.getElementById('modeSelect');
const crfRow = document.getElementById('crfRow');
const crfSlider = document.getElementById('crfSlider');
const crfLabel = document.getElementById('crfLabel');
const targetSizeRow = document.getElementById('targetSizeRow');
const targetSizeInput = document.getElementById('targetSizeInput');
const targetSizeHint = document.getElementById('targetSizeHint');
const processBtn = document.getElementById('processBtn');
const progressBar = document.getElementById('progressBar');
const statusText = document.getElementById('statusText');
const resultRow = document.getElementById('resultRow');
const resultText = document.getElementById('resultText');

// --- File selection ---

dropZone.addEventListener('click', async () => {
  const filePath = await window.api.selectFile();
  if (filePath) loadFile(filePath);
});

// Drag and drop support
dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  const file = e.dataTransfer.files[0];
  if (file) loadFile(file.path);
});

async function loadFile(filePath) {
  currentFilePath = filePath;
  dropText.style.display = 'none';
  preview.style.display = 'block';
  preview.src = filePath;
  controls.style.display = 'block';
  resultRow.style.display = 'none';

  const meta = await window.api.getMetadata(filePath);
  currentDuration = meta.duration;
  startTime.value = 0;
  endTime.value = meta.duration.toFixed(1);
  durationLabel.textContent = `Full length: ${meta.duration.toFixed(1)}s`;
}

// --- CRF slider label ---

function updateCrfLabel() {
  const val = parseInt(crfSlider.value, 10);
  let desc = 'balanced';
  if (val <= 20) desc = 'high quality, larger file';
  else if (val >= 29) desc = 'small file, lower quality';
  crfLabel.textContent = `CRF ${val} (${desc})`;
}
crfSlider.addEventListener('input', updateCrfLabel);
updateCrfLabel();

function updateModeUI() {
  const mode = modeSelect.value;
  crfRow.style.display = mode === 'crf' ? 'flex' : 'none';
  targetSizeRow.style.display = mode === 'targetSize' ? 'flex' : 'none';
  updateTargetSizeHint();
}
modeSelect.addEventListener('change', updateModeUI);
updateModeUI();

// Rough sanity-check hint: warn if the requested size implies a very low bitrate
function updateTargetSizeHint() {
  if (modeSelect.value !== 'targetSize') return;
  const start = parseFloat(startTime.value) || 0;
  const end = parseFloat(endTime.value) || currentDuration;
  const clipDuration = Math.max(0.1, end - start);
  const targetMB = parseFloat(targetSizeInput.value) || 0;
  const impliedKbps = Math.floor((targetMB * 8192) / clipDuration);

  if (impliedKbps < 300) {
    targetSizeHint.textContent = `~${impliedKbps} kbps — very aggressive, expect visible quality loss`;
    targetSizeHint.style.color = '#ff8080';
  } else if (impliedKbps < 800) {
    targetSizeHint.textContent = `~${impliedKbps} kbps — noticeable but usable quality`;
    targetSizeHint.style.color = '#e0c46c';
  } else {
    targetSizeHint.textContent = `~${impliedKbps} kbps — should look decent`;
    targetSizeHint.style.color = '#7ee787';
  }
}
targetSizeInput.addEventListener('input', updateTargetSizeHint);
startTime.addEventListener('input', updateTargetSizeHint);
endTime.addEventListener('input', updateTargetSizeHint);

// --- Progress updates from main process ---

window.api.onProgress((percent) => {
  progressBar.style.display = 'block';
  progressBar.value = Math.min(100, Math.max(0, percent));
  statusText.textContent = `Processing... ${Math.round(percent)}%`;
});

// --- Export ---

processBtn.addEventListener('click', async () => {
  if (!currentFilePath) return;

  const start = parseFloat(startTime.value) || 0;
  const end = parseFloat(endTime.value) || currentDuration;
  const duration = end - start;

  if (duration <= 0) {
    statusText.textContent = 'End time must be after start time.';
    return;
  }

  const defaultName = 'trimmed-output.mp4';
  const savePath = await window.api.selectSavePath(defaultName);
  if (!savePath) return;

  processBtn.disabled = true;
  resultRow.style.display = 'none';
  progressBar.style.display = 'block';
  progressBar.value = 0;
  statusText.textContent = 'Starting...';

  const mode = modeSelect.value;

  try {
    const result = await window.api.processVideo({
      input: currentFilePath,
      output: savePath,
      start,
      duration,
      mode,
      crf: parseInt(crfSlider.value, 10),
      targetSizeMB: parseFloat(targetSizeInput.value) || 10
    });

    const mb = (result.sizeBytes / (1024 * 1024)).toFixed(2);
    statusText.textContent = 'Done.';
    resultRow.style.display = 'flex';
    resultText.textContent = mode === 'targetSize'
      ? `Saved to ${result.path} — ${mb} MB (target was ${targetSizeInput.value} MB)`
      : `Saved to ${result.path} (${mb} MB)`;
  } catch (err) {
    statusText.textContent = `Error: ${err}`;
  } finally {
    processBtn.disabled = false;
  }
});
