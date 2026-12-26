import './lab.css';
import { BATTLE_VARIANTS, type BattleStructureSection, type BattleVariantMeta } from './meta';

const BIOME_LABELS: Record<string, string> = {
  city: '城市',
  plains: '平原',
  desert: '沙漠',
  snow: '雪原',
  volcano: '火山',
  neon: '霓虹',
  future: '未来',
};

const SHOCK_LEAD_SEC = 1.5;

function requireEl<T extends HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`战斗音乐试听页缺少必要元素：${selector}`);
  return el;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** 曲目循环时长（秒）：BPM × 小节数公式，与烘焙脚本一致 */
function durationOf(meta: BattleVariantMeta): number {
  return (meta.bars * meta.beatsPerBar * 60) / meta.bpm;
}

function barSecOf(meta: BattleVariantMeta): number {
  return (60 / meta.bpm) * meta.beatsPerBar;
}

function timeSigLabel(meta: BattleVariantMeta): string {
  return Math.abs(meta.beatsPerBar - 3.5) < 1e-6 ? '7/8' : `${meta.beatsPerBar}/4`;
}

function formatTime(sec: number, decimals = 0): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const rest = safe - m * 60;
  if (decimals > 0) return `${m}:${rest.toFixed(decimals).padStart(decimals + 3, '0')}`;
  return `${m}:${String(Math.floor(rest)).padStart(2, '0')}`;
}

function isShockSection(meta: BattleVariantMeta, section: BattleStructureSection): boolean {
  return typeof meta.contactShockBar === 'number' && section.startBar === meta.contactShockBar;
}

/* ───────── 页面元素 ───────── */

const grid = requireEl<HTMLElement>('#variant-grid');
const playerBar = requireEl<HTMLElement>('.player-bar');
const nowPlaying = requireEl<HTMLElement>('#now-playing');
const nowDot = requireEl<HTMLElement>('#now-dot');
const eq = requireEl<HTMLElement>('#eq');
const prevBtn = requireEl<HTMLButtonElement>('#prev-btn');
const playBtn = requireEl<HTMLButtonElement>('#play-btn');
const nextBtn = requireEl<HTMLButtonElement>('#next-btn');
const loopBtn = requireEl<HTMLButtonElement>('#loop-btn');
const volumeSlider = requireEl<HTMLInputElement>('#volume-slider');
const volumeVal = requireEl<HTMLElement>('#volume-val');
const progressTrack = requireEl<HTMLElement>('#progress-track');
const progressFill = requireEl<HTMLElement>('#progress-fill');
const progressHead = requireEl<HTMLElement>('#progress-head');
const progressMarks = requireEl<HTMLElement>('#progress-marks');
const timeCur = requireEl<HTMLElement>('#time-cur');
const timeDur = requireEl<HTMLElement>('#time-dur');

/* ───────── 播放器状态 ───────── */

const audio = new Audio();
audio.loop = true;
audio.preload = 'auto';
audio.volume = 0.8;

let currentIndex = -1;
/** false = 单曲循环（默认，体验无缝循环）；true = 9 首播完自动接下一首 */
let listMode = false;
let rafId = 0;
let dragging = false;

interface CardUI {
  card: HTMLElement;
  playBtn: HTMLButtonElement;
  statsEl: HTMLElement;
}

const cardUIs: CardUI[] = [];

/* ───────── 构建曲目卡片 ───────── */

function buildCards(): void {
  BATTLE_VARIANTS.forEach((meta, index) => {
    const dur = durationOf(meta);
    const barSec = barSecOf(meta);
    const hasShock = typeof meta.contactShockBar === 'number';
    const shockT = hasShock ? (meta.contactShockBar as number) * barSec : 0;

    const card = document.createElement('article');
    card.className = 'card';
    if (hasShock) card.classList.add('is-shock-variant');
    card.style.setProperty('--accent', meta.accent);
    card.style.setProperty('--accent2', meta.accent2);
    card.dataset.id = meta.id;

    const chips: string[] = [
      `<span class="chip">${meta.bpm} BPM</span>`,
      `<span class="chip">${timeSigLabel(meta)} · ${meta.bars} 小节</span>`,
      `<span class="chip">${dur.toFixed(1)}s 无缝循环</span>`,
      `<span class="chip chip-key">${escapeHtml(meta.keyName)}</span>`,
      `<span class="chip">±10 音分音高调制</span>`,
    ];
    if (hasShock) {
      chips.push(`<span class="chip chip-shock">⚡ 接触惊吓 @ ${formatTime(shockT, 1)}（前 ${meta.contactShockBar} 小节潜伏）</span>`);
    } else if (meta.bars <= 4) {
      chips.push(`<span class="chip">仅第一段循环</span>`);
    }

    const sections = meta.structure
      .map((s) => {
        const shock = isShockSection(meta, s);
        return `
          <button type="button" class="section-row${shock ? ' is-shock' : ''}" data-bar="${s.startBar}" title="从第 ${s.startBar + 1} 小节开始播放">
            <span class="section-label">${escapeHtml(s.label)}</span>
            <span class="section-body">
              <span class="section-name">${escapeHtml(s.name)}<span class="section-bars">第 ${s.startBar + 1}–${s.endBar} 小节</span></span>
              <span class="section-note">${escapeHtml(s.note)}</span>
            </span>
          </button>`;
      })
      .join('');

    const tags = meta.tags.map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join('');
    const biomeTags = meta.suggestedBiomes
      .map((b) => `<span class="tag tag-biome">适合：${escapeHtml(BIOME_LABELS[b] ?? b)}</span>`)
      .join('');

    card.innerHTML = `
      <div class="card-head">
        <span class="card-index">${escapeHtml(meta.code)}</span>
        <div class="card-title-wrap">
          <h3 class="card-title">${escapeHtml(meta.name)}<span class="card-en">${escapeHtml(meta.englishName)}</span></h3>
          <p class="card-genre">${escapeHtml(meta.genre)}</p>
        </div>
        <div class="card-actions">
          <button type="button" class="play-btn" aria-pressed="false">▶ 试听</button>
          ${hasShock ? `<button type="button" class="btn-shock" title="从惊吓点前 ${SHOCK_LEAD_SEC} 秒开始播放">⚡ 听惊吓点</button>` : ''}
        </div>
      </div>
      <p class="card-tagline">${escapeHtml(meta.tagline)}</p>
      <div class="chips">${chips.join('')}</div>
      <p class="card-desc">${escapeHtml(meta.description)}</p>
      <details class="card-details">
        <summary>编曲细节（律动 / 和声 / 配器 / 混音）</summary>
        <dl>
          <dt>律动</dt><dd>${escapeHtml(meta.groove)}</dd>
          <dt>和声</dt><dd>${escapeHtml(meta.harmony)}</dd>
          <dt>配器</dt><dd>${escapeHtml(meta.instrumentation)}</dd>
          <dt>混音</dt><dd>${escapeHtml(meta.mixNote)}</dd>
        </dl>
      </details>
      <div class="structure">
        <div class="structure-head"><span>段落结构</span><span class="hint">点击段落，从该小节开始试听</span></div>
        ${sections}
      </div>
      <div class="tags">${tags}${biomeTags}</div>
      <div class="card-stats"></div>
    `;

    const playBtnEl = card.querySelector<HTMLButtonElement>('.play-btn');
    if (!playBtnEl) throw new Error(`卡片 ${meta.id} 缺少播放按钮`);
    playBtnEl.addEventListener('click', () => {
      if (currentIndex === index && !audio.paused) {
        audio.pause();
      } else {
        startTrack(index, 0);
      }
    });

    const shockBtn = card.querySelector<HTMLButtonElement>('.btn-shock');
    if (shockBtn && hasShock) {
      shockBtn.addEventListener('click', () => {
        startTrack(index, Math.max(0, shockT - SHOCK_LEAD_SEC));
      });
    }

    for (const row of card.querySelectorAll<HTMLButtonElement>('.section-row')) {
      row.addEventListener('click', () => {
        const bar = Number(row.dataset.bar ?? '0');
        startTrack(index, bar * barSec);
      });
    }

    const statsEl = card.querySelector<HTMLElement>('.card-stats');
    if (!statsEl) throw new Error(`卡片 ${meta.id} 缺少统计区域`);

    grid.append(card);
    cardUIs.push({ card, playBtn: playBtnEl, statsEl });
  });
}

/* ───────── 播放控制 ───────── */

function currentMeta(): BattleVariantMeta | null {
  return currentIndex >= 0 ? BATTLE_VARIANTS[currentIndex] ?? null : null;
}

function setNow(text: string, tone: 'ok' | 'error' = 'ok'): void {
  nowPlaying.textContent = text;
  nowPlaying.dataset.tone = tone;
}

function playAudio(): void {
  const p = audio.play();
  if (p) {
    void p.catch(() => {
      setNow('播放被浏览器拦截或音频加载失败，请再点一次播放', 'error');
      syncUi();
    });
  }
}

function seekTo(sec: number): void {
  const meta = currentMeta();
  if (!meta) return;
  const dur = durationOf(meta);
  try {
    audio.currentTime = clampNum(sec, 0, Math.max(0, dur - 0.02));
  } catch {
    // 元数据尚未就绪时由 loadedmetadata 回调补做跳转
  }
  updateProgress();
}

function startTrack(index: number, startAt = 0, autoplay = true): void {
  const meta = BATTLE_VARIANTS[index];
  if (!meta) return;
  const sameTrack = currentIndex === index && audio.src.includes(`/${meta.id}.wav`);

  if (sameTrack) {
    seekTo(startAt);
    if (autoplay) playAudio();
    syncUi();
    return;
  }

  currentIndex = index;
  audio.loop = !listMode;
  audio.src = `/assets/maps/battle-redesign/${meta.id}.wav`;
  audio.load();
  buildMarks(meta);

  const applyStart = (): void => {
    try {
      audio.currentTime = clampNum(startAt, 0, Math.max(0, durationOf(meta) - 0.05));
    } catch {
      // 忽略：部分浏览器在 load 后极短时间内拒绝设置 currentTime
    }
    updateProgress();
  };
  audio.addEventListener('loadedmetadata', applyStart, { once: true });
  if (audio.readyState >= 1) applyStart();

  syncUi();
  if (autoplay) playAudio();
}

function stepTrack(delta: number): void {
  const n = BATTLE_VARIANTS.length;
  const nextIndex = currentIndex < 0 ? 0 : (currentIndex + delta + n) % n;
  startTrack(nextIndex, 0, true);
}

function togglePlay(): void {
  if (currentIndex < 0) {
    startTrack(0, 0, true);
    return;
  }
  if (audio.paused) playAudio();
  else audio.pause();
}

function syncUi(): void {
  const meta = currentMeta();
  const playing = currentIndex >= 0 && !audio.paused && !audio.ended;

  cardUIs.forEach((ui, i) => {
    const active = i === currentIndex;
    ui.card.classList.toggle('is-active', active);
    ui.card.classList.toggle('is-playing', active && playing);
    ui.playBtn.textContent = active && playing ? '⏸ 暂停' : '▶ 试听';
    ui.playBtn.setAttribute('aria-pressed', String(active && playing));
  });

  playBtn.textContent = playing ? '⏸ 暂停' : '▶ 播放';
  playBtn.setAttribute('aria-pressed', String(playing));
  loopBtn.textContent = listMode ? '➡ 连续播放' : '🔁 单曲循环';
  loopBtn.setAttribute('aria-pressed', String(listMode));
  nowDot.classList.toggle('is-live', playing);
  eq.classList.toggle('is-live', playing);
  playerBar.style.setProperty('--accent', meta ? meta.accent : '#38bdf8');

  if (!meta) {
    setNow('未播放 · 点击下方任意曲目开始试听');
    return;
  }
  const state = playing ? '正在播放' : audio.paused && audio.currentTime > 0 ? '已暂停' : '已就绪';
  setNow(`${state}：${meta.code} ${meta.name} · ${meta.genre}（${currentIndex + 1} / ${BATTLE_VARIANTS.length}）`);
}

/* ───────── 进度条与段落刻度 ───────── */

function buildMarks(meta: BattleVariantMeta): void {
  progressMarks.innerHTML = '';
  for (const s of meta.structure) {
    const mark = document.createElement('span');
    const shock = isShockSection(meta, s);
    mark.className = shock ? 'mark is-shock' : 'mark';
    mark.style.left = `${(s.startBar / meta.bars) * 100}%`;
    mark.title = `${s.label} ${s.name}（第 ${s.startBar + 1} 小节）`;
    if (shock) {
      const label = document.createElement('span');
      label.className = 'mark-label';
      label.textContent = '⚡ 惊吓';
      mark.append(label);
    }
    progressMarks.append(mark);
  }
}

function updateProgress(): void {
  const meta = currentMeta();
  const dur = meta ? durationOf(meta) : 0;
  const cur = meta ? clampNum(audio.currentTime || 0, 0, dur) : 0;
  const pct = dur > 0 ? (cur / dur) * 100 : 0;
  progressFill.style.width = `${pct}%`;
  progressHead.style.left = `${pct}%`;
  timeCur.textContent = formatTime(cur);
  timeDur.textContent = formatTime(dur);
}

function seekFromPointer(clientX: number): void {
  const rect = progressTrack.getBoundingClientRect();
  if (rect.width <= 0) return;
  const ratio = clampNum((clientX - rect.left) / rect.width, 0, 1);
  if (currentIndex < 0) {
    startTrack(0, ratio * durationOf(BATTLE_VARIANTS[0]));
    return;
  }
  const meta = currentMeta();
  if (!meta) return;
  seekTo(ratio * durationOf(meta));
}

/* ───────── 事件绑定 ───────── */

prevBtn.addEventListener('click', () => stepTrack(-1));
nextBtn.addEventListener('click', () => stepTrack(1));
playBtn.addEventListener('click', () => togglePlay());
loopBtn.addEventListener('click', () => {
  listMode = !listMode;
  audio.loop = !listMode;
  syncUi();
});

volumeSlider.addEventListener('input', () => {
  const v = clampNum(Number(volumeSlider.value), 0, 1);
  audio.volume = v;
  volumeVal.textContent = `${Math.round(v * 100)}%`;
});

progressTrack.addEventListener('pointerdown', (e) => {
  dragging = true;
  try {
    progressTrack.setPointerCapture(e.pointerId);
  } catch {
    // 忽略指针捕获失败
  }
  seekFromPointer(e.clientX);
});
progressTrack.addEventListener('pointermove', (e) => {
  if (dragging) seekFromPointer(e.clientX);
});
const endDrag = (e: PointerEvent): void => {
  dragging = false;
  try {
    progressTrack.releasePointerCapture(e.pointerId);
  } catch {
    // 忽略
  }
};
progressTrack.addEventListener('pointerup', endDrag);
progressTrack.addEventListener('pointercancel', endDrag);
progressTrack.addEventListener('keydown', (e) => {
  const meta = currentMeta();
  if (!meta) return;
  const dur = durationOf(meta);
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    seekTo((audio.currentTime || 0) - 2);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    seekTo((audio.currentTime || 0) + 2);
  } else if (e.key === 'Home') {
    e.preventDefault();
    seekTo(0);
  } else if (e.key === 'End') {
    e.preventDefault();
    seekTo(dur - 0.1);
  }
});

window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space') return;
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'BUTTON' || target.tagName === 'SUMMARY')) return;
  e.preventDefault();
  togglePlay();
});

audio.addEventListener('play', () => {
  syncUi();
  cancelAnimationFrame(rafId);
  const tick = (): void => {
    if (audio.paused) return;
    updateProgress();
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
});
audio.addEventListener('pause', () => {
  cancelAnimationFrame(rafId);
  syncUi();
  updateProgress();
});
audio.addEventListener('timeupdate', updateProgress);
audio.addEventListener('loadedmetadata', updateProgress);
audio.addEventListener('ended', () => {
  if (listMode) {
    stepTrack(1);
  } else {
    syncUi();
  }
});
audio.addEventListener('error', () => {
  const meta = currentMeta();
  if (!meta) return;
  setNow(`无法加载 ${meta.id}.wav · 请先运行 npm run bake:battle-music 重新烘焙`, 'error');
  syncUi();
});

/* ───────── 读取烘焙清单中的质检指标（可选增强） ───────── */

interface ManifestVariant {
  id: string;
  stats?: {
    peak: number;
    rms: number;
    spectralCentroid: number;
    seamJumpRatio: number;
  };
  arc?: {
    introRms: number;
    shockRms: number;
    shockPeak: number;
    aftermathRms: number;
    shockSpike: number;
    introVsAftermath: number;
    tailRatio: number;
  };
}

async function loadStats(): Promise<void> {
  try {
    const res = await fetch('/assets/maps/battle-redesign/battle-music-manifest.json', { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as { variants?: ManifestVariant[] };
    const byId = new Map((data.variants ?? []).map((v) => [v.id, v]));
    cardUIs.forEach((ui, i) => {
      const meta = BATTLE_VARIANTS[i];
      const entry = byId.get(meta.id);
      if (!entry?.stats) return;
      const s = entry.stats;
      const parts = [
        `<span class="stat">峰值 <b>${s.peak.toFixed(3)}</b></span>`,
        `<span class="stat">响度 <b>${s.rms.toFixed(3)}</b></span>`,
        `<span class="stat">质心 <b>${s.spectralCentroid.toFixed(0)}Hz</b></span>`,
        `<span class="stat">接缝 <b>${s.seamJumpRatio.toFixed(2)}×</b></span>`,
      ];
      if (entry.arc) {
        parts.push(
          `<span class="stat stat-shock">潜伏/余波 <b>${entry.arc.introVsAftermath.toFixed(2)}</b></span>`,
          `<span class="stat stat-shock">惊吓跃升 <b>${entry.arc.shockSpike.toFixed(2)}×</b></span>`,
          `<span class="stat stat-shock">余波段 <b>${entry.arc.aftermathRms.toFixed(2)}</b></span>`,
          `<span class="stat stat-shock">末尾/余波 <b>${entry.arc.tailRatio.toFixed(2)}</b></span>`,
        );
      }
      ui.statsEl.innerHTML = parts.join('');
    });
  } catch {
    // 清单读取失败不影响试听
  }
}

/* ───────── 初始化 ───────── */

buildCards();
syncUi();
updateProgress();
volumeVal.textContent = `${Math.round(audio.volume * 100)}%`;
void loadStats();
