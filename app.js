const startButton = document.getElementById("startButton");
const stopButton = document.getElementById("stopButton");
const clearHistoryButton = document.getElementById("clearHistoryButton");
const sensitivitySlider = document.getElementById("sensitivitySlider");
const sensitivityValueText = document.getElementById("sensitivityValueText");
const voiceFilterCheckbox = document.getElementById("voiceFilterCheckbox");
const voiceFilterText = document.getElementById("voiceFilterText");
const statusText = document.getElementById("statusText");
const volumeText = document.getElementById("volumeText");
const frequencyText = document.getElementById("frequencyText");
const noteText = document.getElementById("noteText");
const stringText = document.getElementById("stringText");
const rangeText = document.getElementById("rangeText");
const currentDurationText = document.getElementById("currentDurationText");
const totalDurationText = document.getElementById("totalDurationText");
const segmentCountText = document.getElementById("segmentCountText");
const filterText = document.getElementById("filterText");
const meterFill = document.getElementById("meterFill");
const historyEmpty = document.getElementById("historyEmpty");
const historyList = document.getElementById("historyList");
const canvas = document.getElementById("waveform");
const canvasCtx = canvas.getContext("2d");

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const CELLO_STRINGS = [
  { name: "C 弦", note: "C2", frequency: 65.41 },
  { name: "G 弦", note: "G2", frequency: 98.0 },
  { name: "D 弦", note: "D3", frequency: 146.83 },
  { name: "A 弦", note: "A3", frequency: 220.0 },
];
const CELLO_RANGE = { min: 55, max: 1200 };
const STORAGE_KEY = "cello-listener-history-v1";
const MIN_SEGMENT_MS = 800;
const MAX_GAP_MS = 900;
const DEFAULT_SENSITIVITY = 65;

let audioContext;
let analyser;
let mediaStream;
let sourceNode;
let animationId;
let timeData;
let pitchData;
let frequencyData;

let sensitivity = DEFAULT_SENSITIVITY;
let activeCelloSegment = null;
let lastFrameTime = 0;
let historyRecords = loadHistory();
let voiceFilterEnabled = true;
let pitchHistory = [];

function loadHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error("加载历史记录失败", error);
    return [];
  }
}

function saveHistory() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(historyRecords));
}

function getHistoryTotalMs() {
  return historyRecords.reduce((sum, item) => sum + item.durationMs, 0);
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function formatDateTime(timestamp) {
  return new Date(timestamp).toLocaleString("zh-CN", {
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function renderHistory() {
  historyList.innerHTML = "";
  historyEmpty.style.display = historyRecords.length ? "none" : "block";
  segmentCountText.textContent = String(historyRecords.length);
  totalDurationText.textContent = formatDuration(getHistoryTotalMs());

  historyRecords
    .slice()
    .reverse()
    .forEach((record, index) => {
      const item = document.createElement("article");
      item.className = "history-item";
      item.innerHTML = `
        <div class="history-index">片段 ${historyRecords.length - index}</div>
        <div class="history-time">${formatDateTime(record.startTime)} - ${formatDateTime(record.endTime)}</div>
        <div class="history-duration">${formatDuration(record.durationMs)}</div>
      `;
      historyList.appendChild(item);
    });
}

function noteFromFrequency(frequency) {
  const midi = Math.round(69 + 12 * Math.log2(frequency / 440));
  const noteName = NOTE_NAMES[(midi + 1200) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${noteName}${octave}`;
}

function closestCelloString(frequency) {
  let best = CELLO_STRINGS[0];
  let bestDiff = Infinity;

  for (const celloString of CELLO_STRINGS) {
    const diff = Math.abs(celloString.frequency - frequency);
    if (diff < bestDiff) {
      best = celloString;
      bestDiff = diff;
    }
  }

  return `${best.name} (${best.note})`;
}

function getVolumeThreshold() {
  return Math.round(8 - sensitivity / 20);
}

function getRangeMax() {
  return CELLO_RANGE.max + sensitivity * 4;
}

function getVolumePercentage(buffer) {
  let sum = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    const normalized = (buffer[i] - 128) / 128;
    sum += normalized * normalized;
  }

  const rms = Math.sqrt(sum / buffer.length);
  return Math.min(100, Math.round(rms * 280));
}

function updatePitchHistory(frequency, volume) {
  if (frequency > 0 && volume >= getVolumeThreshold()) {
    pitchHistory.push(frequency);
    if (pitchHistory.length > 10) {
      pitchHistory.shift();
    }
  } else {
    pitchHistory = [];
  }
}

function getPitchSpread() {
  if (pitchHistory.length < 4) {
    return 0;
  }
  return Math.max(...pitchHistory) - Math.min(...pitchHistory);
}

function getSpectralCentroid() {
  analyser.getByteFrequencyData(frequencyData);

  const binWidth = audioContext.sampleRate / analyser.fftSize;
  let weightedSum = 0;
  let totalEnergy = 0;

  for (let i = 1; i < frequencyData.length; i += 1) {
    const magnitude = frequencyData[i] / 255;
    const frequency = i * binWidth;
    weightedSum += frequency * magnitude;
    totalEnergy += magnitude;
  }

  return totalEnergy > 0 ? weightedSum / totalEnergy : 0;
}

function looksLikeSinging(frequency, volume) {
  if (!voiceFilterEnabled || frequency <= 0 || volume < getVolumeThreshold()) {
    return false;
  }

  const inVocalRange = frequency >= 85 && frequency <= 340;
  if (!inVocalRange) {
    return false;
  }

  const pitchSpread = getPitchSpread();
  const centroid = getSpectralCentroid();
  const looseSpreadLimit = 22 + ((100 - sensitivity) / 100) * 10;
  const centroidLimit = 1100 - (sensitivity / 100) * 180;

  return pitchSpread >= looseSpreadLimit && centroid >= centroidLimit;
}

function autoCorrelate(buffer, sampleRate) {
  let rms = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    const sample = buffer[i];
    rms += sample * sample;
  }
  rms = Math.sqrt(rms / buffer.length);
  if (rms < 0.01) {
    return -1;
  }

  let start = 0;
  let end = buffer.length - 1;
  const threshold = 0.2;

  for (let i = 0; i < buffer.length / 2; i += 1) {
    if (Math.abs(buffer[i]) < threshold) {
      start = i;
      break;
    }
  }

  for (let i = 1; i < buffer.length / 2; i += 1) {
    if (Math.abs(buffer[buffer.length - i]) < threshold) {
      end = buffer.length - i;
      break;
    }
  }

  const sliced = buffer.slice(start, end);
  const correlations = new Array(sliced.length).fill(0);

  for (let lag = 0; lag < sliced.length; lag += 1) {
    for (let i = 0; i < sliced.length - lag; i += 1) {
      correlations[lag] += sliced[i] * sliced[i + lag];
    }
  }

  let bestOffset = -1;
  let bestCorrelation = -1;

  for (let lag = 8; lag < correlations.length; lag += 1) {
    if (correlations[lag] > bestCorrelation) {
      bestCorrelation = correlations[lag];
      bestOffset = lag;
    }
  }

  if (bestOffset === -1) {
    return -1;
  }

  return sampleRate / bestOffset;
}

function drawWaveform(dataArray) {
  canvasCtx.clearRect(0, 0, canvas.width, canvas.height);
  canvasCtx.lineWidth = 2;
  canvasCtx.strokeStyle = "#f2c078";
  canvasCtx.beginPath();

  const sliceWidth = canvas.width / dataArray.length;
  let x = 0;

  for (let i = 0; i < dataArray.length; i += 1) {
    const y = (dataArray[i] / 255) * canvas.height;
    if (i === 0) {
      canvasCtx.moveTo(x, y);
    } else {
      canvasCtx.lineTo(x, y);
    }
    x += sliceWidth;
  }

  canvasCtx.stroke();
}

function finalizeActiveSegment(endTime) {
  if (!activeCelloSegment) {
    return;
  }

  if (activeCelloSegment.accumulatedMs >= MIN_SEGMENT_MS) {
    historyRecords.push({
      startTime: activeCelloSegment.startTime,
      endTime,
      durationMs: activeCelloSegment.accumulatedMs,
    });
    saveHistory();
    renderHistory();
  }

  activeCelloSegment = null;
}

function updateDurations(nowMs, isCello) {
  if (isCello && !activeCelloSegment) {
    activeCelloSegment = {
      startTime: nowMs,
      accumulatedMs: 0,
      silenceMs: 0,
    };
  }

  if (isCello && activeCelloSegment && lastFrameTime) {
    const deltaMs = nowMs - lastFrameTime;
    if (activeCelloSegment.silenceMs > 0) {
      activeCelloSegment.accumulatedMs += activeCelloSegment.silenceMs;
      activeCelloSegment.silenceMs = 0;
    }
    activeCelloSegment.accumulatedMs += deltaMs;
    currentDurationText.textContent = formatDuration(activeCelloSegment.accumulatedMs);
    totalDurationText.textContent = formatDuration(getHistoryTotalMs() + activeCelloSegment.accumulatedMs);
    return;
  }

  if (!isCello && activeCelloSegment && lastFrameTime) {
    activeCelloSegment.silenceMs += nowMs - lastFrameTime;
    if (activeCelloSegment.silenceMs >= MAX_GAP_MS) {
      finalizeActiveSegment(nowMs - activeCelloSegment.silenceMs);
      currentDurationText.textContent = "00:00";
      totalDurationText.textContent = formatDuration(getHistoryTotalMs());
      return;
    }

    activeCelloSegment.accumulatedMs += nowMs - lastFrameTime;
    currentDurationText.textContent = formatDuration(activeCelloSegment.accumulatedMs);
    totalDurationText.textContent = formatDuration(getHistoryTotalMs() + activeCelloSegment.accumulatedMs);
    return;
  }

  currentDurationText.textContent = "00:00";
  totalDurationText.textContent = formatDuration(getHistoryTotalMs());
}

function updateSensitivityUI() {
  sensitivityValueText.textContent = `${sensitivity}%`;
}

function updateVoiceFilterUI() {
  voiceFilterText.textContent = voiceFilterEnabled ? "已开启" : "已关闭";
}

function tick() {
  analyser.getByteTimeDomainData(timeData);
  analyser.getFloatTimeDomainData(pitchData);

  const volume = getVolumePercentage(timeData);
  const frequency = autoCorrelate(pitchData, audioContext.sampleRate);
  updatePitchHistory(frequency, volume);
  const minVolume = getVolumeThreshold();
  const maxRange = getRangeMax();
  const singing = looksLikeSinging(frequency, volume);
  const isCello =
    !singing &&
    frequency > 0 &&
    volume >= minVolume &&
    frequency >= CELLO_RANGE.min &&
    frequency <= maxRange;
  const nowMs = Date.now();

  volumeText.textContent = `${volume}%`;
  meterFill.style.width = `${volume}%`;

  if (frequency <= 0 || volume < minVolume) {
    frequencyText.textContent = "-- Hz";
    noteText.textContent = "--";
    stringText.textContent = "--";
    rangeText.textContent = "声音太弱";
    rangeText.style.color = "var(--muted)";
  } else if (singing) {
    frequencyText.textContent = `${frequency.toFixed(1)} Hz`;
    noteText.textContent = noteFromFrequency(frequency);
    stringText.textContent = "--";
    rangeText.textContent = "像唱歌，已过滤";
    rangeText.style.color = "var(--warn)";
  } else {
    frequencyText.textContent = `${frequency.toFixed(1)} Hz`;
    noteText.textContent = noteFromFrequency(frequency);
    stringText.textContent = closestCelloString(frequency);
    rangeText.textContent = isCello ? "在大提琴音域内" : "超出大提琴常见音域";
    rangeText.style.color = isCello ? "var(--ok)" : "var(--danger)";
  }

  filterText.textContent = voiceFilterEnabled ? `简单识别 ${sensitivity}% + 人声过滤` : `简单识别 ${sensitivity}%`;
  filterText.style.color = "var(--text)";

  updateDurations(nowMs, isCello);
  drawWaveform(timeData);

  lastFrameTime = nowMs;
  animationId = requestAnimationFrame(tick);
}

async function startListening() {
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    audioContext = new AudioContext();
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;

    sourceNode = audioContext.createMediaStreamSource(mediaStream);
    sourceNode.connect(analyser);

    timeData = new Uint8Array(analyser.fftSize);
    pitchData = new Float32Array(analyser.fftSize);
    frequencyData = new Uint8Array(analyser.frequencyBinCount);
    pitchHistory = [];
    lastFrameTime = Date.now();

    statusText.textContent = "监听中";
    statusText.style.color = "var(--ok)";
    startButton.disabled = true;
    stopButton.disabled = false;

    tick();
  } catch (error) {
    console.error(error);
    statusText.textContent = "麦克风启动失败";
    rangeText.textContent = "请检查浏览器权限";
    rangeText.style.color = "var(--danger)";
  }
}

function stopListening() {
  cancelAnimationFrame(animationId);
  finalizeActiveSegment(Date.now());

  if (sourceNode) {
    sourceNode.disconnect();
    sourceNode = null;
  }

  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }

  if (audioContext) {
    audioContext.close();
    audioContext = null;
  }

  statusText.textContent = "已停止";
  statusText.style.color = "var(--muted)";
  volumeText.textContent = "0%";
  frequencyText.textContent = "-- Hz";
  noteText.textContent = "--";
  stringText.textContent = "--";
  rangeText.textContent = "等待输入";
  rangeText.style.color = "var(--muted)";
  filterText.textContent = `简单识别 ${sensitivity}%`;
  filterText.style.color = "var(--text)";
  meterFill.style.width = "0%";
  currentDurationText.textContent = "00:00";
  totalDurationText.textContent = formatDuration(getHistoryTotalMs());
  canvasCtx.clearRect(0, 0, canvas.width, canvas.height);
  lastFrameTime = 0;
  pitchHistory = [];
  startButton.disabled = false;
  stopButton.disabled = true;
}

function clearHistory() {
  historyRecords = [];
  saveHistory();
  renderHistory();
  totalDurationText.textContent = activeCelloSegment
    ? formatDuration(activeCelloSegment.accumulatedMs)
    : "00:00";
}

function handleSensitivityChange(event) {
  sensitivity = Number(event.target.value);
  updateSensitivityUI();
  filterText.textContent = voiceFilterEnabled ? `简单识别 ${sensitivity}% + 人声过滤` : `简单识别 ${sensitivity}%`;
}

function handleVoiceFilterChange(event) {
  voiceFilterEnabled = event.target.checked;
  updateVoiceFilterUI();
  filterText.textContent = voiceFilterEnabled ? `简单识别 ${sensitivity}% + 人声过滤` : `简单识别 ${sensitivity}%`;
}

updateSensitivityUI();
updateVoiceFilterUI();
renderHistory();
filterText.textContent = `简单识别 ${sensitivity}% + 人声过滤`;
startButton.addEventListener("click", startListening);
stopButton.addEventListener("click", stopListening);
clearHistoryButton.addEventListener("click", clearHistory);
sensitivitySlider.addEventListener("input", handleSensitivityChange);
voiceFilterCheckbox.addEventListener("change", handleVoiceFilterChange);
