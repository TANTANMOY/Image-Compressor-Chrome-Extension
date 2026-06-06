// State
let originalFile = null;
let compressedDataUrl = null;
let compressedBlob = null;
let targetKb = 200;

// DOM refs
const fileInput = document.getElementById('fileInput');
const dropzone = document.getElementById('dropzone');
const compressBtn = document.getElementById('compressBtn');
const downloadBtn = document.getElementById('downloadBtn');
const customKb = document.getElementById('customKb');
const qualitySlider = document.getElementById('qualitySlider');
const qualityDisplay = document.getElementById('qualityDisplay');
const progressArea = document.getElementById('progressArea');
const progressFill = document.getElementById('progressFill');
const progressLabel = document.getElementById('progressLabel');
const resultArea = document.getElementById('resultArea');
const errorMsg = document.getElementById('errorMsg');
const presetBtns = document.querySelectorAll('.preset-btn');

// Preset buttons
presetBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    presetBtns.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    targetKb = parseInt(btn.dataset.kb);
    customKb.value = targetKb;
  });
});

customKb.addEventListener('input', () => {
  targetKb = parseInt(customKb.value) || 200;
  presetBtns.forEach(b => b.classList.remove('active'));
  const match = [...presetBtns].find(b => parseInt(b.dataset.kb) === targetKb);
  if (match) match.classList.add('active');
});

qualitySlider.addEventListener('input', () => {
  qualityDisplay.textContent = qualitySlider.value + '%';
});

// Drag & drop
dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('drag-over'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
dropzone.addEventListener('drop', e => {
  e.preventDefault();
  dropzone.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file) handleFile(file);
});

fileInput.addEventListener('change', () => {
  if (fileInput.files[0]) handleFile(fileInput.files[0]);
});

function handleFile(file) {
  if (!file.type.match(/image\/(jpeg|png)/)) {
    showError('Only JPG and PNG files are supported.');
    return;
  }
  originalFile = file;
  hideError();
  resultArea.style.display = 'none';

  // Show original preview
  const reader = new FileReader();
  reader.onload = e => {
    document.getElementById('originalPreview').src = e.target.result;
    document.getElementById('originalSize').textContent = formatSize(file.size);
  };
  reader.readAsDataURL(file);

  // Update drop zone label
  dropzone.querySelector('.dz-title').textContent = file.name;
  dropzone.querySelector('.dz-sub').textContent = formatSize(file.size) + ' · Click to change';

  compressBtn.disabled = false;
  compressBtn.textContent = 'Compress Image';
}

compressBtn.addEventListener('click', async () => {
  if (!originalFile) return;
  hideError();
  resultArea.style.display = 'none';
  await compressImage();
});

async function compressImage() {
  const maxQuality = parseInt(qualitySlider.value) / 100;
  const targetBytes = (parseInt(customKb.value) || 200) * 1024;
  const isPng = originalFile.type === 'image/png';

  showProgress('Loading image...', 10);

  const img = await loadImage(originalFile);
  showProgress('Compressing...', 30);

  let result;

  if (isPng) {
    // For PNG: try reducing dimensions if file is large, then compress as PNG
    result = await compressPng(img, originalFile, targetBytes, maxQuality);
  } else {
    // For JPG: binary search on quality
    result = await compressJpeg(img, targetBytes, maxQuality);
  }

  showProgress('Finalizing...', 90);

  compressedDataUrl = result.dataUrl;
  compressedBlob = result.blob;

  // Show results
  setTimeout(() => {
    hideProgress();
    showResults(result);
  }, 300);
}

async function compressJpeg(img, targetBytes, maxQuality) {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);

  // Binary search on quality
  let lo = 0.01, hi = maxQuality, best = null;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    const dataUrl = canvas.toDataURL('image/jpeg', mid);
    const blob = dataUrlToBlob(dataUrl);

    if (blob.size <= targetBytes) {
      best = { dataUrl, blob, quality: mid };
      lo = mid;
    } else {
      hi = mid;
    }
    if (hi - lo < 0.005) break;
    setProgress(30 + Math.round((i / 20) * 50));
  }

  // If even lowest quality is too big, scale down image
  if (!best) {
    best = await scaleDownAndCompress(img, targetBytes, maxQuality, 'image/jpeg');
  }

  return best;
}

async function compressPng(img, originalFile, targetBytes, maxQuality) {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);

  // PNG doesn't have a quality parameter — try at native resolution first
  const dataUrl = canvas.toDataURL('image/png');
  const blob = dataUrlToBlob(dataUrl);

  if (blob.size <= targetBytes) {
    return { dataUrl, blob, quality: 1 };
  }

  // Scale down until it fits
  return await scaleDownAndCompress(img, targetBytes, maxQuality, 'image/png');
}

async function scaleDownAndCompress(img, targetBytes, maxQuality, mimeType) {
  const isJpeg = mimeType === 'image/jpeg';
  let scale = 0.9;
  let best = null;

  while (scale >= 0.1) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const quality = isJpeg ? maxQuality : undefined;
    const dataUrl = canvas.toDataURL(mimeType, quality);
    const blob = dataUrlToBlob(dataUrl);

    if (blob.size <= targetBytes) {
      best = { dataUrl, blob, quality: scale, scaled: true, scale };
      break;
    }
    scale -= 0.05;
  }

  if (!best) {
    // Last resort: smallest possible
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * 0.1);
    canvas.height = Math.round(img.naturalHeight * 0.1);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL(mimeType, isJpeg ? 0.1 : undefined);
    const blob = dataUrlToBlob(dataUrl);
    best = { dataUrl, blob, quality: 0.1, scaled: true, scale: 0.1, warning: true };
  }

  return best;
}

function showResults(result) {
  document.getElementById('compressedPreview').src = result.dataUrl;

  const originalBytes = originalFile.size;
  const compressedBytes = result.blob.size;
  const saving = Math.round((1 - compressedBytes / originalBytes) * 100);
  const targetBytes = (parseInt(customKb.value) || 200) * 1024;

  const sizeEl = document.getElementById('compressedSize');
  sizeEl.textContent = formatSize(compressedBytes);
  sizeEl.className = 'card-size ' + (compressedBytes <= targetBytes ? 'success' : 'warning');

  const badge = document.getElementById('savingBadge');
  if (saving > 0) {
    badge.textContent = `✅ Saved ${saving}% · ${formatSize(originalBytes - compressedBytes)} smaller`;
  } else {
    badge.textContent = `⚠️ Image already optimized`;
  }

  if (result.scaled) {
    badge.textContent += ` · Resized to ${Math.round(result.scale * 100)}%`;
  }

  resultArea.style.display = 'block';
}

downloadBtn.addEventListener('click', () => {
  if (!compressedDataUrl) return;
  const ext = originalFile.type === 'image/png' ? 'png' : 'jpg';
  const baseName = originalFile.name.replace(/\.[^.]+$/, '');
  const a = document.createElement('a');
  a.href = compressedDataUrl;
  a.download = `${baseName}_compressed.${ext}`;
  a.click();
});

// Helpers
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = reject;
    img.src = url;
  });
}

function dataUrlToBlob(dataUrl) {
  const arr = dataUrl.split(',');
  const mime = arr[0].match(/:(.*?);/)[1];
  const bstr = atob(arr[1]);
  const u8arr = new Uint8Array(bstr.length);
  for (let i = 0; i < bstr.length; i++) u8arr[i] = bstr.charCodeAt(i);
  return new Blob([u8arr], { type: mime });
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return bytes + ' B';
}

function showProgress(msg, pct) {
  progressArea.style.display = 'block';
  compressBtn.disabled = true;
  compressBtn.textContent = 'Compressing...';
  setProgress(pct);
  progressLabel.textContent = msg;
}

function setProgress(pct) {
  progressFill.style.width = pct + '%';
}

function hideProgress() {
  progressArea.style.display = 'none';
  compressBtn.disabled = false;
  compressBtn.textContent = 'Compress Again';
}

function showError(msg) {
  errorMsg.textContent = msg;
  errorMsg.style.display = 'block';
}

function hideError() {
  errorMsg.style.display = 'none';
}
