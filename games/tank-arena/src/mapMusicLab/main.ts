import './lab.css';
import {
  MAP_MUSIC_BIOME_ORDER,
  getMapMusicDuration,
  getMapMusicStyle,
} from '../maps/mapMusic';
import { MapMusicPlayer } from '../maps/mapMusicPlayer';
import { getBiomePalette, type BiomeId } from '../mapTerrain';

const player = new MapMusicPlayer({ volume: 0.8 });

function requireEl<T extends HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`地图音乐试听页缺少必要元素：${selector}`);
  return el;
}

const grid = requireEl<HTMLElement>('#map-grid');
const playerBar = requireEl<HTMLElement>('.player-bar');
const nowPlaying = requireEl<HTMLElement>('#now-playing');
const nowDot = requireEl<HTMLElement>('#now-dot');
const stopBtn = requireEl<HTMLButtonElement>('#stop-btn');
const volumeSlider = requireEl<HTMLInputElement>('#volume-slider');
const volumeVal = requireEl<HTMLElement>('#volume-val');
const visualizer = requireEl<HTMLCanvasElement>('#visualizer');
const vctx = visualizer.getContext('2d');

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface TrackUI {
  row: HTMLElement;
  biome: BiomeId;
}

interface CardUI {
  card: HTMLElement;
  biome: BiomeId;
  track: TrackUI;
}

const cards: CardUI[] = [];

function buildCards(): void {
  for (const [index, biome] of MAP_MUSIC_BIOME_ORDER.entries()) {
    const style = getMapMusicStyle(biome);
    const palette = getBiomePalette(biome);
    const card = document.createElement('article');
    card.className = 'card';
    card.style.setProperty('--accent', palette.accentColor);
    card.dataset.biome = biome;

    const swatches = palette.swatches.map((c) => `<i style="background:${c}"></i>`).join('');
    const head = document.createElement('div');
    head.className = 'card-head';
    head.innerHTML = `
      <span class="card-index">${String(index + 1).padStart(2, '0')}</span>
      <div class="card-title-wrap">
        <h3 class="card-title">${escapeHtml(style.name)}</h3>
        <p class="card-key">环境：${escapeHtml(style.keyName)}</p>
      </div>
      <span class="swatches" aria-hidden="true">${swatches}</span>
    `;

    const tracksWrap = document.createElement('div');
    tracksWrap.className = 'tracks';

    const dur = getMapMusicDuration(biome);
    const row = document.createElement('div');
    row.className = 'track-row';
    row.dataset.biome = biome;
    row.innerHTML = `
      <button type="button" class="play-btn">♪ 环境</button>
      <div class="track-info">
        <div class="track-head">
          <span class="track-title">${escapeHtml(style.ambientTitle)}</span>
          <span class="track-meta">${style.ambientBpm} BPM · ${style.bars} 小节 · ${dur.toFixed(1)}s 无缝循环</span>
        </div>
        <p class="track-note">${escapeHtml(style.ambientNote)}</p>
        <p class="track-inst">配器：${escapeHtml(style.ambientInstrumentation)}</p>
      </div>
    `;
    const btn = row.querySelector<HTMLButtonElement>('.play-btn');
    btn?.addEventListener('click', () => {
      void startTrack(biome);
    });
    tracksWrap.append(row);

    card.append(head, tracksWrap);
    grid.append(card);
    cards.push({ card, biome, track: { row, biome } });
  }
}

function setNow(text: string, tone: 'ok' | 'error' = 'ok'): void {
  nowPlaying.textContent = text;
  nowPlaying.dataset.tone = tone;
}

function describeNow(biome: BiomeId): string {
  const style = getMapMusicStyle(biome);
  return `正在播放：${style.name} · 环境《${style.ambientTitle}》`;
}

function syncUi(): void {
  const playing = player.isPlaying;
  const curBiome = player.biome;
  for (const c of cards) {
    const active = playing && c.biome === curBiome;
    c.card.classList.toggle('is-active', active);
    c.track.row.classList.toggle('is-playing', active);
  }
  stopBtn.disabled = !playing;
  nowDot.classList.toggle('is-live', playing);
}

async function startTrack(biome: BiomeId): Promise<void> {
  const style = getMapMusicStyle(biome);
  const palette = getBiomePalette(biome);
  playerBar.style.setProperty('--accent', palette.accentColor);
  if (player.isPlaying && player.biome === biome) {
    setNow(describeNow(biome));
    syncUi();
    return;
  }
  setNow(`正在加载「${style.name}」环境音乐…`);
  try {
    await player.play(biome);
    setNow(describeNow(biome));
  } catch (err) {
    setNow(err instanceof Error ? err.message : '音乐加载失败', 'error');
  }
  syncUi();
}

stopBtn.addEventListener('click', () => {
  player.stop();
  setNow('已停止 · 点击下方任意曲目重新开始');
  syncUi();
});

volumeSlider.addEventListener('input', () => {
  const v = Number(volumeSlider.value);
  player.setVolume(v);
  volumeVal.textContent = `${Math.round(v * 100)}%`;
});

/* ───────────────────────── 频谱可视化 ───────────────────────── */

let canvasDpr = 1;
function resizeCanvas(): void {
  canvasDpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const rect = visualizer.getBoundingClientRect();
  visualizer.width = Math.max(1, Math.round(rect.width * canvasDpr));
  visualizer.height = Math.max(1, Math.round(rect.height * canvasDpr));
}

const freqData = new Uint8Array(128);
let idlePhase = 0;

function drawVisualizer(): void {
  requestAnimationFrame(drawVisualizer);
  if (!vctx) return;
  const w = visualizer.width;
  const h = visualizer.height;
  vctx.clearRect(0, 0, w, h);
  const accent = getComputedStyle(playerBar).getPropertyValue('--accent').trim() || '#38bdf8';
  const analyser = player.getAnalyser();
  const live = player.isPlaying && analyser !== null;
  const bars = 56;
  const gap = 2.2 * canvasDpr;
  const barW = (w - gap * (bars - 1)) / bars;

  if (live && analyser) {
    analyser.getByteFrequencyData(freqData);
  }

  for (let i = 0; i < bars; i += 1) {
    let level: number;
    if (live) {
      const bin = Math.min(freqData.length - 1, Math.floor(Math.pow(i / bars, 1.55) * (freqData.length - 1)));
      level = Math.pow(freqData[bin] / 255, 1.35);
    } else {
      level = 0.05 + 0.03 * Math.sin(idlePhase + i * 0.42);
    }
    const barH = Math.max(2 * canvasDpr, level * (h - 8 * canvasDpr));
    const x = i * (barW + gap);
    const y = h - barH - 3 * canvasDpr;
    vctx.globalAlpha = live ? 0.9 - (i / bars) * 0.35 : 0.28;
    vctx.fillStyle = accent;
    vctx.fillRect(x, y, barW, barH);
    if (live && level > 0.02) {
      vctx.globalAlpha = 0.95;
      vctx.fillStyle = '#ffffff';
      vctx.fillRect(x, y, barW, Math.min(barH, 2 * canvasDpr));
    }
  }
  vctx.globalAlpha = 1;
  idlePhase += 0.03;
}

/* ───────────────────────── 启动 ───────────────────────── */

buildCards();
syncUi();
resizeCanvas();
new ResizeObserver(() => resizeCanvas()).observe(visualizer);
requestAnimationFrame(drawVisualizer);
