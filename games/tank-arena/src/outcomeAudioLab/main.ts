import './lab.css';
import {
  OUTCOME_AUDIO_BRIEF,
  OUTCOME_AUDIO_SAMPLE_RATE,
  OUTCOME_CLIP_INFO,
  OUTCOME_CLIP_ORDER,
  OUTCOME_GAME_MIX,
  OUTCOME_TIMELINES,
  analyzeOutcomeAudio,
  type OutcomeAudioStats,
  type OutcomeClipKind,
  type OutcomeTimelineEvent,
} from '../outcomeAudio/outcomeAudio';
import { OutcomeAudioPlayer } from '../outcomeAudio/outcomeAudioPlayer';

/* ───────────────────────── 烘焙 WAV 读取与波形峰值 ───────────────────────── */

interface ParsedWave {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

async function loadBakedWave(file: string): Promise<ParsedWave | null> {
  try {
    const res = await fetch(`/assets/outcome/audio/${file}`);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const view = new DataView(buf);
    if (view.getUint32(0, false) !== 0x52494646) return null; // 'RIFF'
    const channels = view.getUint16(22, true);
    const sampleRate = view.getUint32(24, true);
    const bits = view.getUint16(34, true);
    const dataBytes = view.getUint32(40, true);
    if (channels !== 2 || bits !== 16) return null;
    const frames = dataBytes / 4;
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      left[i] = view.getInt16(44 + i * 4, true) / 32768;
      right[i] = view.getInt16(46 + i * 4, true) / 32768;
    }
    return { left, right, sampleRate, duration: frames / sampleRate };
  } catch {
    return null;
  }
}

function computePeaks(wave: ParsedWave, buckets: number): Float32Array {
  const peaks = new Float32Array(buckets);
  const n = wave.left.length;
  if (n === 0 || buckets === 0) return peaks;
  for (let b = 0; b < buckets; b++) {
    const i0 = Math.floor((b / buckets) * n);
    const i1 = Math.max(i0 + 1, Math.min(n, Math.floor(((b + 1) / buckets) * n)));
    let p = 0;
    for (let i = i0; i < i1; i++) {
      p = Math.max(p, Math.abs(wave.left[i]), Math.abs(wave.right[i]));
    }
    peaks[b] = p;
  }
  return peaks;
}

/* ───────────────────────── 卡片定义与运行时 ───────────────────────── */

interface CardSpec {
  kind: OutcomeClipKind;
  accent: string;
  chip: string;
  stageTag: string;
  role: string;
  specHtml: string;
}

interface CardRuntime {
  spec: CardSpec;
  info: (typeof OUTCOME_CLIP_INFO)[OutcomeClipKind];
  duration: number;
  events: readonly OutcomeTimelineEvent[];
  card: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  dpr: number;
  pill: HTMLElement;
  pillText: HTMLElement;
  playBtn: HTMLButtonElement;
  stopBtn: HTMLButtonElement;
  progressNow: HTMLElement;
  progressPhase: HTMLElement;
  meterVals: Record<string, HTMLElement>;
  meterFills: Record<string, HTMLElement>;
  chips: HTMLElement[];
  wave: ParsedWave | null;
  peaks: Float32Array | null;
  stats: OutcomeAudioStats | null;
  startAt: number | null;
  raf: number;
  playing: boolean;
  finished: boolean;
}

const CARD_SPECS: readonly CardSpec[] = [
  {
    kind: 'base-explosion',
    accent: '#FB923C',
    chip: '6.0s · 基地 HP 归零',
    stageTag: 'EXPLOSION · 6.0s',
    role: '基地 HP 归零（sim.ts · baseDestroyed 事件）时立即触发：点火脆裂 → 主爆轰 → 立体声冲击波 → 五次连锁副爆 → 反应堆断电 → 结构垮塌 → 长尾余震。',
    specHtml:
      `<strong>驱动事件：</strong>baseDestroyed（任意一方基地被毁）· 游戏内与既有 base-destroyed 终局音分层叠加<br />` +
      `<strong>声学构成：</strong>72→20Hz 主爆轰 + 36/72/118/204Hz 结构模态 · 1050→130Hz 左右去相关冲击波 · 0.22/0.48/0.82/1.18/1.62s 五次副爆 · 720→32Hz 断电滑频 · 92Hz 垮塌轰鸣 · 40→20Hz 余震<br />` +
      `<strong>素材：</strong>base-destroyed-explosion.wav（6.0s，44.1kHz / 16-bit 立体声）`,
  },
  {
    kind: 'victory',
    accent: '#FBBF24',
    chip: '5.2s · D 大调 120 BPM',
    stageTag: 'VICTORY · 5.2s',
    role: '玩家摧毁敌方基地（sim.ts · victory.winner === player）时，在爆炸后延迟 1.25s 进入：军鼓滚奏引子 → D–A–D–F# 号角动机 → A–B–C# 上行 → D 大调全奏 → 收束落槌。',
    specHtml:
      `<strong>驱动事件：</strong>victory.winner === 'player'（敌方基地被毁）· 延迟 ${OUTCOME_AUDIO_BRIEF.demo.victoryDelaySec}s 进入<br />` +
      `<strong>声学构成：</strong>D 大调 120 BPM · 铜管 PolyBLEP 锯齿 + 包络跟踪低通 + tanh 过载（左右 ±6 音分双声部）· 定音鼓 / 军鼓 / 镲片 · 合唱铺底 · 1175 / 1760 / 2349Hz 战术确认三连音<br />` +
      `<strong>素材：</strong>victory-fanfare.wav（5.2s，44.1kHz / 16-bit 立体声）`,
  },
  {
    kind: 'draw',
    accent: '#94A3B8',
    chip: '4.8s · A 小调 96 BPM',
    stageTag: 'DRAW · 4.8s',
    role: '双方基地同帧熔毁或 20 分钟超时（sim.ts · victory.winner === null）时，延迟 0.8s 进入：低调引子 → A–C–E–A 沉稳动机 → F–G–A 上行 → 开放式 A 小调长音（不解决）→ 收束余振。',
    specHtml:
      `<strong>驱动事件：</strong>victory.winner === null（双毁 / 超时平局）· 延迟 ${OUTCOME_AUDIO_BRIEF.draw.delaySec}s 进入<br />` +
      `<strong>声学构成：</strong>A 小调 96 BPM · 中性铜管双声部 · 定音鼓 / 军鼓 / 轻镲 · 开放式 A 小调和弦不解决到 D 大调，表达势均力敌<br />` +
      `<strong>素材：</strong>draw-fanfare.wav（4.8s，44.1kHz / 16-bit 立体声）`,
  },
  {
    kind: 'demo',
    accent: '#38BDF8',
    chip: '6.45s · 游戏内实际混音',
    stageTag: 'FINALE DEMO · 6.45s',
    role: '还原游戏内终局听感：0.00s 既有 base-destroyed 终局音（×0.85）+ 新基地摧毁爆炸（×0.8）同时触发，1.25s 玩家胜利号角（×0.9）进入，主音量统一 0.85。',
    specHtml:
      `<strong>混音参数：</strong>主音量 ${OUTCOME_GAME_MIX.masterVolume} · 既有终局音 ×${OUTCOME_GAME_MIX.baseDestroyedGain} · 新爆炸 ×${OUTCOME_GAME_MIX.explosionGain} · 胜利号角 ×${OUTCOME_GAME_MIX.victoryGain}（延迟 ${OUTCOME_AUDIO_BRIEF.demo.victoryDelaySec}s）<br />` +
      `<strong>声学构成：</strong>既有 base-destroyed（核心殉爆 + 断电 + 垮塌）+ 新爆炸（主爆轰 + 冲击波 + 副爆 + 余震）+ 胜利号角（D 大调全奏），母线 tanh 软限幅<br />` +
      `<strong>素材：</strong>finale-demo.wav（6.45s，44.1kHz / 16-bit 立体声）`,
  },
];

const grid = document.getElementById('outcome-grid');
if (!grid) throw new Error('找不到 #outcome-grid');

const player = new OutcomeAudioPlayer();
const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement | null;
const volumeVal = document.getElementById('volume-val');
const demoBtn = document.getElementById('demo-btn') as HTMLButtonElement | null;
const stopAllBtn = document.getElementById('stop-all-btn') as HTMLButtonElement | null;

const cards: CardRuntime[] = [];

async function unlockPlayer(): Promise<void> {
  await player.unlock();
  if (volumeSlider) player.setMasterVolume(Number(volumeSlider.value));
}

function makeBtn(label: string, cls = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn ${cls}`.trim();
  b.textContent = label;
  return b;
}

function buildCard(spec: CardSpec, index: number): CardRuntime {
  const info = OUTCOME_CLIP_INFO[spec.kind];
  const events = OUTCOME_TIMELINES[spec.kind];
  const duration = spec.kind === 'base-explosion'
    ? OUTCOME_AUDIO_BRIEF.baseExplosion.duration
    : spec.kind === 'victory'
      ? OUTCOME_AUDIO_BRIEF.victory.duration
      : spec.kind === 'draw'
        ? OUTCOME_AUDIO_BRIEF.draw.duration
        : OUTCOME_AUDIO_BRIEF.demo.duration;

  const card = document.createElement('article');
  card.className = 'card';
  card.style.setProperty('--accent', spec.accent);
  card.dataset.card = spec.kind;

  const head = document.createElement('div');
  head.className = 'card-head';
  head.innerHTML = `<div class="card-title-wrap"><span class="card-sub">0${index}</span><h3 class="card-title">${info.label}</h3></div><span class="accent-chip"><i></i>${spec.chip}</span>`;
  const roleEl = document.createElement('div');
  roleEl.className = 'role-line';
  roleEl.textContent = spec.role;

  const stage = document.createElement('div');
  stage.className = 'wave-stage';
  const canvas = document.createElement('canvas');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 上下文');
  const pill = document.createElement('span');
  pill.className = 'stage-pill';
  const dot = document.createElement('i');
  const pillText = document.createElement('span');
  pillText.textContent = '待机';
  pill.append(dot, pillText);
  const tag = document.createElement('span');
  tag.className = 'stage-ammo';
  tag.textContent = spec.stageTag;
  stage.append(canvas, pill, tag);

  const legend = document.createElement('div');
  legend.className = 'wave-legend';
  const chips: HTMLElement[] = [];
  for (const ev of events) {
    const chip = document.createElement('span');
    chip.className = 'timeline-chip';
    chip.title = ev.detail;
    chip.innerHTML = `<span class="tc-time">${ev.t.toFixed(2)}s</span>${ev.label}`;
    legend.append(chip);
    chips.push(chip);
  }

  const meters = document.createElement('div');
  meters.className = 'meters meters-4';
  const metricDefs: ReadonlyArray<readonly [string, string]> = [
    ['峰值', 'mv-peak'],
    ['响度 RMS', 'mv-rms'],
    ['低频占比', 'mv-low'],
    ['频谱质心', 'mv-centroid'],
  ];
  const meterVals: Record<string, HTMLElement> = {};
  const meterFills: Record<string, HTMLElement> = {};
  for (const [label, key] of metricDefs) {
    const wrap = document.createElement('div');
    wrap.className = 'meter';
    wrap.innerHTML = `<div class="meter-label"><span>${label}</span><span class="mv">—</span></div><div class="meter-track"><div class="meter-fill"></div></div>`;
    meters.append(wrap);
    meterVals[key] = wrap.querySelector<HTMLElement>('.mv')!;
    meterFills[key] = wrap.querySelector<HTMLElement>('.meter-fill')!;
  }

  const progressLine = document.createElement('div');
  progressLine.className = 'progress-line';
  const progressNow = document.createElement('span');
  progressNow.className = 'pl-now';
  progressNow.textContent = '0.00s / ' + duration.toFixed(2) + 's';
  const progressPhase = document.createElement('span');
  progressPhase.textContent = '就绪 · 点击播放';
  progressLine.append(progressNow, progressPhase);

  const controls = document.createElement('div');
  controls.className = 'controls';
  const row = document.createElement('div');
  row.className = 'btn-row';
  const playBtn = makeBtn(`▶ 播放「${info.label}」`, 'btn-primary');
  const stopBtn = makeBtn('⏹ 停止');
  stopBtn.disabled = true;
  row.append(playBtn, stopBtn);
  controls.append(row);

  const specBox = document.createElement('div');
  specBox.className = 'spec-box';
  specBox.innerHTML = spec.specHtml;

  const foot = document.createElement('div');
  foot.className = 'card-foot';
  foot.innerHTML = `<span>BAKED: ${info.file}</span><span>${info.drivenBy}</span>`;

  card.append(head, roleEl, stage, legend, meters, progressLine, controls, specBox, foot);
  grid!.append(card);

  const rt: CardRuntime = {
    spec,
    info,
    duration,
    events,
    card,
    canvas,
    ctx,
    dpr,
    pill,
    pillText,
    playBtn,
    stopBtn,
    progressNow,
    progressPhase,
    meterVals,
    meterFills,
    chips,
    wave: null,
    peaks: null,
    stats: null,
    startAt: null,
    raf: 0,
    playing: false,
    finished: false,
  };
  return rt;
}

/* ───────────────────────── 波形绘制 ───────────────────────── */

function resizeCanvas(rt: CardRuntime): void {
  const rect = rt.canvas.getBoundingClientRect();
  const w = Math.max(240, Math.round(rect.width || 560));
  const h = Math.max(120, Math.round(rect.height || 176));
  rt.canvas.width = Math.round(w * rt.dpr);
  rt.canvas.height = Math.round(h * rt.dpr);
}

function drawCard(rt: CardRuntime, elapsed: number): void {
  const ctx = rt.ctx;
  const w = rt.canvas.width / rt.dpr;
  const h = rt.canvas.height / rt.dpr;
  ctx.setTransform(rt.dpr, 0, 0, rt.dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // 背景
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0c172c');
  bg.addColorStop(1, '#081020');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  // 网格点
  ctx.fillStyle = 'rgba(148,163,184,0.12)';
  for (let gx = 16; gx < w; gx += 26) {
    for (let gy = 16; gy < h; gy += 26) ctx.fillRect(gx, gy, 1.2, 1.2);
  }

  const mid = h * 0.54;
  const half = h * 0.36;
  // 零线
  ctx.strokeStyle = 'rgba(148,163,184,0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(w, mid);
  ctx.stroke();

  // 波形柱
  const peaks = rt.peaks;
  if (peaks && peaks.length > 0) {
    const n = peaks.length;
    const step = Math.max(1, Math.floor(n / w));
    const grad = ctx.createLinearGradient(0, mid - half, 0, mid + half);
    grad.addColorStop(0, rt.spec.accent);
    grad.addColorStop(0.5, rt.spec.accent);
    grad.addColorStop(1, rt.spec.accent);
    ctx.fillStyle = grad;
    ctx.globalAlpha = 0.86;
    for (let x = 0; x < w; x += 1) {
      const b = Math.min(n - 1, Math.floor((x / w) * n));
      let p = 0;
      for (let k = 0; k < step && b + k < n; k++) p = Math.max(p, peaks[b + k]);
      const amp = Math.max(0.6, Math.pow(p, 0.82) * half);
      ctx.fillRect(x, mid - amp, 1, amp * 2);
    }
    ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = 'rgba(148,163,184,0.35)';
    ctx.font = '12px "Cascadia Code", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('正在加载烘焙波形…', w / 2, mid + 4);
  }

  // 时间线节点竖线
  ctx.setLineDash([3, 4]);
  for (const ev of rt.events) {
    const x = Math.max(2, Math.min(w - 2, (ev.t / rt.duration) * w));
    ctx.strokeStyle = 'rgba(226,232,240,0.3)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, 8);
    ctx.lineTo(x, h - 8);
    ctx.stroke();
    ctx.fillStyle = rt.spec.accent;
    ctx.beginPath();
    ctx.arc(x, 10, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.setLineDash([]);

  // 播放进度：已播区域压暗 + 播放头
  if (elapsed > 0.0001) {
    const px = Math.max(0, Math.min(w, (elapsed / rt.duration) * w));
    ctx.fillStyle = 'rgba(7,12,23,0.5)';
    ctx.fillRect(0, 0, px, h);
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillRect(px - 1, 0, 2, h);
    ctx.shadowColor = rt.spec.accent;
    ctx.shadowBlur = 12;
    ctx.fillStyle = rt.spec.accent;
    ctx.beginPath();
    ctx.arc(px, mid, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // 角落时间刻度
  ctx.fillStyle = 'rgba(148,163,184,0.55)';
  ctx.font = '10px "Cascadia Code", Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('0.0s', 8, h - 8);
  ctx.textAlign = 'right';
  ctx.fillText(rt.duration.toFixed(2) + 's', w - 8, h - 8);
}

/* ───────────────────────── 播放控制 ───────────────────────── */

function phaseAt(rt: CardRuntime, elapsed: number): string {
  let phase = rt.events[0]?.label ?? '';
  for (const ev of rt.events) if (elapsed >= ev.t) phase = ev.label;
  return phase;
}

function refreshChips(rt: CardRuntime, elapsed: number, playing: boolean): void {
  for (let i = 0; i < rt.chips.length; i++) {
    const ev = rt.events[i];
    const next = rt.events[i + 1];
    const chip = rt.chips[i];
    chip.classList.remove('is-now', 'is-done');
    if (!playing && elapsed <= 0) continue;
    if (elapsed >= ev.t && (!next || elapsed < next.t)) {
      if (playing) chip.classList.add('is-now');
      else chip.classList.add('is-done');
    } else if (elapsed >= ev.t) {
      chip.classList.add('is-done');
    }
  }
}

function resetCard(rt: CardRuntime): void {
  if (rt.raf) cancelAnimationFrame(rt.raf);
  rt.raf = 0;
  rt.playing = false;
  rt.finished = false;
  rt.startAt = null;
  rt.card.classList.remove('is-playing');
  rt.playBtn.classList.remove('is-on');
  rt.stopBtn.disabled = true;
  rt.pill.classList.remove('is-live');
  rt.pillText.textContent = '待机';
  rt.progressNow.textContent = `0.00s / ${rt.duration.toFixed(2)}s`;
  rt.progressPhase.textContent = '就绪 · 点击播放';
  refreshChips(rt, 0, false);
  drawCard(rt, 0);
}

function finishCard(rt: CardRuntime): void {
  rt.playing = false;
  rt.finished = true;
  rt.startAt = null;
  rt.card.classList.remove('is-playing');
  rt.playBtn.classList.remove('is-on');
  rt.stopBtn.disabled = true;
  rt.pill.classList.remove('is-live');
  rt.pillText.textContent = '已播完';
  rt.progressNow.textContent = `${rt.duration.toFixed(2)}s / ${rt.duration.toFixed(2)}s`;
  rt.progressPhase.textContent = '播放结束';
  refreshChips(rt, rt.duration + 1, false);
  drawCard(rt, 0);
}

function tickCard(rt: CardRuntime): void {
  if (!rt.playing || rt.startAt === null) return;
  const elapsed = Math.min(rt.duration, (performance.now() - rt.startAt) / 1000);
  rt.progressNow.textContent = `${elapsed.toFixed(2)}s / ${rt.duration.toFixed(2)}s`;
  rt.progressPhase.textContent = `阶段：${phaseAt(rt, elapsed)}`;
  refreshChips(rt, elapsed, true);
  drawCard(rt, elapsed);
  if (elapsed >= rt.duration) {
    finishCard(rt);
    return;
  }
  rt.raf = requestAnimationFrame(() => tickCard(rt));
}

async function playCard(rt: CardRuntime): Promise<void> {
  await unlockPlayer();
  player.stopAll();
  for (const c of cards) {
    if (c !== rt) resetCard(c);
  }
  if (rt.raf) cancelAnimationFrame(rt.raf);
  resetCard(rt);
  rt.playing = true;
  rt.finished = false;
  rt.card.classList.add('is-playing');
  rt.playBtn.classList.add('is-on');
  rt.stopBtn.disabled = false;
  rt.pill.classList.add('is-live');
  rt.pillText.textContent = '播放中';
  rt.startAt = performance.now();
  player.play(rt.spec.kind, {}, 0.92);
  tickCard(rt);
}

function stopAll(): void {
  player.stopAll();
  for (const c of cards) resetCard(c);
}

/* ───────────────────────── 构建卡片与数据加载 ───────────────────────── */

const runtimeByKind = new Map<OutcomeClipKind, CardRuntime>();

for (let i = 0; i < CARD_SPECS.length; i++) {
  const spec = CARD_SPECS[i];
  const rt = buildCard(spec, i + 1);
  cards.push(rt);
  runtimeByKind.set(spec.kind, rt);

  rt.playBtn.addEventListener('click', () => {
    void playCard(rt);
  });
  rt.stopBtn.addEventListener('click', () => {
    player.stopAll();
    resetCard(rt);
  });

  // 初始尺寸与绘制
  requestAnimationFrame(() => {
    resizeCanvas(rt);
    drawCard(rt, 0);
  });

  // 异步读取烘焙 WAV：波形峰值 + 声学统计
  void (async () => {
    const wave = await loadBakedWave(rt.info.file);
    if (!wave) return;
    rt.wave = wave;
    const stats = analyzeOutcomeAudio(wave);
    rt.stats = stats;
    rt.meterVals['mv-peak'].textContent = stats.peak.toFixed(3);
    rt.meterVals['mv-rms'].textContent = stats.rms.toFixed(3);
    rt.meterVals['mv-low'].textContent = `${(stats.lowRatio * 100).toFixed(1)}%`;
    rt.meterVals['mv-centroid'].textContent = `${Math.round(stats.spectralCentroidHz)} Hz`;
    rt.meterFills['mv-peak'].style.width = `${Math.min(1, stats.peak) * 100}%`;
    rt.meterFills['mv-rms'].style.width = `${Math.min(1, stats.rms / 0.3) * 100}%`;
    rt.meterFills['mv-low'].style.width = `${Math.min(1, stats.lowRatio) * 100}%`;
    rt.meterFills['mv-centroid'].style.width = `${Math.min(1, stats.spectralCentroidHz / 8000) * 100}%`;
    const buckets = Math.max(240, Math.round(rt.canvas.getBoundingClientRect().width * rt.dpr));
    rt.peaks = computePeaks(wave, buckets);
    if (!rt.playing) drawCard(rt, 0);
  })();
}

window.addEventListener('resize', () => {
  for (const rt of cards) {
    if (!rt.wave) continue;
    resizeCanvas(rt);
    const buckets = Math.max(240, Math.round(rt.canvas.getBoundingClientRect().width * rt.dpr));
    rt.peaks = computePeaks(rt.wave, buckets);
    if (!rt.playing) drawCard(rt, 0);
  }
});

if (volumeSlider) {
  volumeSlider.addEventListener('input', () => {
    const v = Number(volumeSlider.value);
    if (volumeVal) volumeVal.textContent = `${Math.round(v * 100)}%`;
    player.setMasterVolume(v);
  });
}

if (demoBtn) {
  demoBtn.addEventListener('click', () => {
    const rt = runtimeByKind.get('demo');
    if (rt) void playCard(rt);
  });
}

if (stopAllBtn) {
  stopAllBtn.addEventListener('click', () => stopAll());
}

// 供调试 / 自动化验证使用
(window as unknown as { __outcomeAudioLab?: unknown }).__outcomeAudioLab = {
  cards,
  player,
  playKind: (kind: OutcomeClipKind) => {
    const rt = runtimeByKind.get(kind);
    return rt ? playCard(rt) : Promise.resolve();
  },
  stopAll,
  sampleRate: OUTCOME_AUDIO_SAMPLE_RATE,
  order: OUTCOME_CLIP_ORDER,
};
