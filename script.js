const bandNames = ['Delta', 'Theta', 'Alpha', 'Beta', 'Gamma'];
const stageNames = ['Wake', 'N1', 'N2', 'N3', 'REM'];
const configs = {
  raw: { amp: 1.0, noise: 1.0, color: '#00d4ff' },
  filtered: { amp: 0.72, noise: 0.22, color: '#5be7ff' },
  recon: { amp: 0.85, noise: 0.10, color: '#eaf6ff' }
};

const canvases = ['rawCanvas', 'filteredCanvas', 'reconCanvas'].map(id => document.getElementById(id));
const ctxs = canvases.map(c => c.getContext('2d'));
const history = canvases.map(() => []);
const dims = canvases.map(() => ({ w: 0, h: 0 }));
const bandContainer = document.getElementById('bands');
const bandFills = [];
bandNames.forEach(name => {
  const row = document.createElement('div');
  row.className = 'band';
  row.innerHTML = `<div>${name}</div><div class="bar-track"><div class="bar-fill"></div></div><div class="band-val">0%</div>`;
  bandContainer.appendChild(row);
  bandFills.push({ fill: row.querySelector('.bar-fill'), val: row.querySelector('.band-val') });
});

const state = {
  running: false,
  paused: true,
  startTime: null,
  elapsed: 0,
  stageIndex: 2,
  spindleCount: 0,
  lastSpindleAt: 0,
  signalPhase: 0,
  eventCount: 0,
  speed: 1,
  freezeGrid: false,
  patient: { name: '张**', id: 'MD-240518', age: 34, note: '失眠 3 年', summary: '入睡困难，伴多梦和夜间觉醒，建议连续监测。' }
};

const timerEl = document.getElementById('timer');
const connDot = document.getElementById('connDot');
const connText = document.getElementById('connText');
const stageText = document.getElementById('stageText');
const hrVal = document.getElementById('hrVal');
const spo2Val = document.getElementById('spo2Val');
const spindleCount = document.getElementById('spindleCount');
const eventList = document.getElementById('eventList');
const stageGrid = [...document.querySelectorAll('.stage')];
const patientInfo = document.getElementById('patientInfo');
const patientSelect = document.getElementById('patientSelect');
const speedRange = document.getElementById('speedRange');
const freezeGrid = document.getElementById('freezeGrid');
const modalBackdrop = document.getElementById('modalBackdrop');

function resizeCanvas(canvas, ctx, dim) {
  const rect = canvas.parentElement.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.floor(rect.width * ratio);
  canvas.height = Math.floor(rect.height * ratio);
  canvas.style.width = rect.width + 'px';
  canvas.style.height = rect.height + 'px';
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  dim.w = rect.width;
  dim.h = rect.height;
}

function resizeAll() {
  canvases.forEach((canvas, i) => resizeCanvas(canvas, ctxs[i], dims[i]));
}
window.addEventListener('resize', resizeAll);
resizeAll();

function formatTime(ms) {
  const total = Math.floor(ms / 1000);
  const h = String(Math.floor(total / 3600)).padStart(2, '0');
  const m = String(Math.floor(total % 3600 / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function renderPatient() {
  patientInfo.textContent = `${state.patient.name} / ID: ${state.patient.id}`;
  patientSelect.value = `${state.patient.name} / ID: ${state.patient.id}`;
  document.getElementById('patientName').value = state.patient.name;
  document.getElementById('patientId').value = state.patient.id;
  document.getElementById('patientAge').value = state.patient.age;
  document.getElementById('patientNote').value = state.patient.note;
  document.getElementById('patientSummary').value = state.patient.summary;
}

function addEvent(text) {
  const el = document.createElement('div');
  el.className = 'event-item';
  el.textContent = text;
  el.addEventListener('click', () => {
    el.classList.toggle('pinned');
    el.textContent = `${el.textContent.replace(' · 已固定', '')}${el.classList.contains('pinned') ? ' · 已固定' : ''}`;
  });
  eventList.prepend(el);
  while (eventList.children.length > 8) eventList.removeChild(eventList.lastChild);
}

function setStage(index, manual = false) {
  state.stageIndex = index;
  stageGrid.forEach((el, i) => el.classList.toggle('active', i === index));
  stageText.textContent = stageNames[index];
  if (manual) addEvent(`手动切换分期至 ${stageNames[index]}`);
}

function updateVitals() {
  const t = performance.now() / 1000;
  hrVal.textContent = Math.round(72 + Math.sin(t * 0.8) * 5 + Math.sin(t * 1.7) * 2);
  spo2Val.textContent = Math.round(98 + Math.sin(t * 0.4) * 0.4);
  const bands = [28, 22, 26, 16, 8].map((base, i) => Math.max(4, Math.min(96, base + Math.sin(t * (0.6 + i * 0.13)) * 10 + (Math.random() - 0.5) * 8)));
  bands.forEach((v, i) => {
    bandFills[i].fill.style.width = v + '%';
    bandFills[i].val.textContent = Math.round(v) + '%';
  });
}

function drawGrid(ctx, w, h) {
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(0, 212, 255, 0.07)';
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 60) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y < h; y += 28) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  ctx.restore();
}

function sampleSignal(t, type) {
  const base = Math.sin(t * 1.4) * 0.6 + Math.sin(t * 3.3) * 0.25 + Math.sin(t * 7.1) * 0.12;
  const drift = Math.sin(t * 0.12) * 0.9;
  const noise = (Math.random() - 0.5) * configs[type].noise;
  let spindle = 0;
  const cycle = Math.sin(t * 0.35);
  if (type !== 'raw' && Math.abs(cycle) > 0.94) spindle = Math.sin(t * 26) * 0.7 * Math.max(0, (Math.abs(cycle) - 0.94) * 16);
  return drift * 0.55 + base * configs[type].amp + noise + spindle;
}

function pushSample() {
  const now = performance.now() / 1000;
  state.signalPhase += 0.06 * state.speed;
  const t = state.signalPhase + now * 0.2 * state.speed;
  const vals = [sampleSignal(t, 'raw'), sampleSignal(t, 'filtered'), sampleSignal(t, 'recon')];
  vals.forEach((v, i) => {
    history[i].push(v);
    const limit = Math.floor(dims[i].w);
    if (history[i].length > limit) history[i].shift();
  });
  if (Math.random() < 0.012 && now - state.lastSpindleAt > 1.2) {
    state.spindleCount += 1;
    state.lastSpindleAt = now;
    spindleCount.textContent = state.spindleCount;
    addEvent(`AI 检出纺锤波 #${state.spindleCount} · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`);
  }
  if (Math.random() < 0.008) setStage((state.stageIndex + (Math.random() > 0.5 ? 1 : -1) + 5) % 5);
}

function drawWave(ctx, dim, data, color, withMarkers = false) {
  const { w, h } = dim;
  if (!state.freezeGrid) drawGrid(ctx, w, h); else ctx.clearRect(0, 0, w, h);
  if (!data.length) return;
  const center = h / 2;
  const scale = h * 0.28;
  ctx.save();
  ctx.lineWidth = 2;
  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  ctx.beginPath();
  data.forEach((v, i) => {
    const x = i;
    const y = center - v * scale;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.shadowBlur = 0;
  if (withMarkers) {
    ctx.fillStyle = '#ff6b6b';
    for (let i = 30; i < data.length - 30; i += 90) {
      if (Math.abs(data[i]) > 0.62) {
        const x = i;
        const y = center - data[i] * scale;
        ctx.beginPath();
        ctx.moveTo(x, y - 16);
        ctx.lineTo(x - 8, y - 30);
        ctx.lineTo(x + 8, y - 30);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

function loop() {
  if (state.running && !state.paused) {
    pushSample();
    updateVitals();
    state.elapsed = performance.now() - state.startTime;
    timerEl.textContent = formatTime(state.elapsed);
  }
  ctxs.forEach((ctx, i) => drawWave(ctx, dims[i], history[i], Object.values(configs)[i].color, i === 2));
  requestAnimationFrame(loop);
}

function setConnection(connected) {
  connDot.classList.toggle('warn', !connected);
  connText.textContent = connected ? '已连接' : '断开';
}

document.getElementById('startBtn').addEventListener('click', () => {
  if (!state.running) {
    state.running = true;
    state.paused = false;
    state.startTime = performance.now() - state.elapsed;
    addEvent('开始采集 · 设备握手成功');
    setConnection(true);
  } else {
    state.paused = false;
    addEvent('继续采集');
  }
});

document.getElementById('pauseBtn').addEventListener('click', () => {
  if (!state.running) return;
  state.paused = !state.paused;
  addEvent(state.paused ? '采集已暂停' : '采集继续');
});

document.getElementById('stopBtn').addEventListener('click', () => {
  state.running = false;
  state.paused = true;
  state.elapsed = 0;
  timerEl.textContent = '00:00:00';
  setConnection(false);
  addEvent('停止并保存 · 模拟数据已导出');
});

document.getElementById('markBtn').addEventListener('click', () => {
  state.eventCount += 1;
  addEvent(`人工标记事件 #${state.eventCount} · 疑似睡眠微觉醒`);
});

document.getElementById('editPatientBtn').addEventListener('click', () => modalBackdrop.classList.add('show'));
document.getElementById('cancelEditBtn').addEventListener('click', () => modalBackdrop.classList.remove('show'));
document.getElementById('saveEditBtn').addEventListener('click', () => {
  state.patient.name = document.getElementById('patientName').value.trim() || state.patient.name;
  state.patient.id = document.getElementById('patientId').value.trim() || state.patient.id;
  state.patient.age = document.getElementById('patientAge').value || state.patient.age;
  state.patient.note = document.getElementById('patientNote').value.trim();
  state.patient.summary = document.getElementById('patientSummary').value.trim();
  renderPatient();
  modalBackdrop.classList.remove('show');
  addEvent('患者信息已更新');
});
modalBackdrop.addEventListener('click', e => { if (e.target === modalBackdrop) modalBackdrop.classList.remove('show'); });

patientSelect.addEventListener('change', e => {
  const val = e.target.value;
  const [namePart, idPart] = val.split(' / ID: ');
  state.patient.name = namePart;
  state.patient.id = idPart;
  renderPatient();
  addEvent(`切换患者至 ${val}`);
});
speedRange.addEventListener('input', e => {
  state.speed = Number(e.target.value);
  addEvent(`滚动速度调整为 ${state.speed.toFixed(1)}x`);
});
freezeGrid.addEventListener('change', e => {
  state.freezeGrid = e.target.checked;
  addEvent(state.freezeGrid ? '已锁定波形网格' : '已恢复波形网格');
});

stageGrid.forEach((el, idx) => el.addEventListener('click', () => setStage(idx, true)));
['rawRow', 'filteredRow', 'reconRow'].forEach((id, idx) => {
  document.getElementById(id).addEventListener('click', () => addEvent(`在 ${['Raw EEG', 'Filtered Signal', 'Reconstructed'][idx]} 区域添加事件`));
});

renderPatient();
setConnection(true);
setStage(2);
addEvent('系统初始化完成 · 等待开始采集');
requestAnimationFrame(loop);
