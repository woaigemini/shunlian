/**
 * 独立主菜单界面配乐（纯 TypeScript 离线合成内核，零 DOM 依赖）
 *
 * 五个界面各配 1 首无缝循环配乐：
 *   home     主菜单   「沙盘待命」  D 弗里几亚（D–Eb–F–G–A–Bb–C）· 84 BPM · 8 小节
 *   match    匹配对战 「搜寻信号」  A 小调 + 降二级弗里几亚色彩（A–Bb–C–D–E–F–G）· 112 BPM · 8 小节
 *   bot      人机对战 「铁幕推演」  E 弗里几亚（E–F–G–A–B–C–D）· 96 BPM · 8 小节
 *   garage   坦克库   「机库低鸣」  G 小调（G–A–Bb–C–D–Eb–F）· 76 BPM · 8 小节
 *   settings 设置     「校准静室」  C 小调（C–D–Eb–F–G–Ab–Bb）· 72 BPM · 8 小节
 *
 * 设计约定（与项目战斗音乐硬约束一致）：
 * - 全部采用小调 / 弗里几亚调式，低沉、克制、有战术压迫感，不做明亮欢快的大调编配；
 * - 目标频谱：质心 < 1500 Hz、低频（<250Hz）能量占比 ≥ 0.6、高频（>2.5kHz）能量占比 < 0.08；
 * - 与地图环境音乐同一套「三周期连续合成后取中间周期」做法，所有尾音 / 混响 / 延迟天然跨过循环接缝；
 * - 所有随机量来自固定种子 PRNG，同一参数每次渲染逐采样一致，可离线烘焙为 16-bit 立体声 WAV。
 */

export const MENU_MUSIC_SAMPLE_RATE = 44100;

export type MenuMusicId = 'home' | 'match' | 'bot' | 'garage' | 'settings';

export const MENU_MUSIC_IDS: readonly MenuMusicId[] = ['home', 'match', 'bot', 'garage', 'settings'];

export interface RenderedMenuMusic {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  /** 无缝循环时长（秒） */
  duration: number;
  bpm: number;
  bars: number;
  id: MenuMusicId;
}

export interface MenuMusicMeta {
  id: MenuMusicId;
  /** 对应界面 */
  screen: string;
  name: string;
  englishName: string;
  /** 调式说明（必须为小调 / 弗里几亚体系） */
  keyName: string;
  mode: 'phrygian' | 'minor';
  bpm: number;
  bars: number;
  instrumentation: string;
  description: string;
  mixNote: string;
}

export const MENU_MUSIC_TRACKS: readonly MenuMusicMeta[] = [
  {
    id: 'home',
    screen: '主菜单',
    name: '沙盘待命',
    englishName: 'SANDBOX STANDBY',
    keyName: 'D 弗里几亚（D–Eb–F–G–A–Bb–C）',
    mode: 'phrygian',
    bpm: 84,
    bars: 8,
    instrumentation: 'D 持续低音 · 暗色锯齿长音铺底 · 脉冲低音 · 八分分解拨弦 · 稀疏 FM 钟琴 · 远声纳回波 · 低沉心跳鼓 · 空气噪声床',
    description: 'Dm–Eb–Dm–Cm 两小节一换的弗里几亚和声，铺底压在中低区缓慢呼吸，低音与心跳鼓给出克制的战术脉冲，稀疏钟琴像待命沙盘上偶尔亮起的信标。',
    mixNote: '低通 1500Hz 收顶、低频占比高，无明亮主旋律与欢快节奏型',
  },
  {
    id: 'match',
    screen: '匹配对战',
    name: '搜寻信号',
    englishName: 'SIGNAL HUNT',
    keyName: 'A 小调（含降二级 Bb 弗里几亚色彩：A–Bb–C–D–E–F–G）',
    mode: 'minor',
    bpm: 112,
    bars: 8,
    instrumentation: '脉冲低音固定音型 · 十六分合成拨弦 · 破碎底鼓 · 轻边击 · 低通踩镲 · 声纳钟琴 · 暗色铺底 · 空气噪声床',
    description: 'Am–Bb–Am–Gm 循环推进，十六分拨弦与脉冲低音营造「持续扫描、等待锁定」的搜寻感；声纳钟琴在乒乓延迟里往复，像匹配队列不断向外发出询问。',
    mixNote: '112 BPM 推进但所有高频打击均低通收暗，质心仍压在低频区',
  },
  {
    id: 'bot',
    screen: '人机对战',
    name: '铁幕推演',
    englishName: 'IRON SIMULATION',
    keyName: 'E 弗里几亚（E–F–G–A–B–C–D）',
    mode: 'phrygian',
    bpm: 96,
    bars: 8,
    instrumentation: '行进底鼓与边击 · 机械八分低音 · 铜管感低音区主题 · 暗色铺底 · 机械分解拨弦 · 稀疏钟琴 · 机库嗡鸣噪声床',
    description: 'Em–F–Em–Dm 的弗里几亚行进和声，96 BPM 的机械行军鼓点配低音区铜管主题，像推演沙盘上稳步推进的敌方装甲纵队，克制而具压迫感。',
    mixNote: '主题音区压在 E3 附近，配器全部低通收顶，避免英雄式昂扬大调',
  },
  {
    id: 'garage',
    screen: '坦克库',
    name: '机库低鸣',
    englishName: 'HANGAR HUM',
    keyName: 'G 小调（G–A–Bb–C–D–Eb–F）',
    mode: 'minor',
    bpm: 76,
    bars: 8,
    instrumentation: 'G 五度持续低鸣 · 暖锯齿铺底 · 缓慢四分分解拨弦 · 金属共振钟琴 · 稀疏扳手轻响 · 慢速低音 · 机库嗡鸣噪声床',
    description: 'Gm–Eb–Cm–Dm 缓慢和声像机库里的检修灯依次亮起，五度低鸣与嗡鸣噪声床铺出金属空间的余响，分解拨弦与金属钟琴点缀出冷硬的机械质感。',
    mixNote: '76 BPM 慢速铺底，低频能量占主导，高频金属泛音只作点缀',
  },
  {
    id: 'settings',
    screen: '设置',
    name: '校准静室',
    englishName: 'CALIBRATION ROOM',
    keyName: 'C 小调（C–D–Eb–F–G–Ab–Bb）',
    mode: 'minor',
    bpm: 72,
    bars: 8,
    instrumentation: '极轻 C 持续音 · 玻璃感铺底 · 稀疏低音 · 每拍校准轻响 · 稀疏玻璃钟琴 · 两音拨弦 · 静室底噪',
    description: 'Cm–Ab–Fm–Cm 的安静和声，每拍一声极轻的校准轻响像仪表自检，玻璃铺底与稀疏钟琴留出大片空白，适合在设置界面长时间停留不打扰思考。',
    mixNote: '72 BPM 极简编配，所有音色低通收暗、响度克制',
  },
];

export function getMenuMusicMeta(id: MenuMusicId): MenuMusicMeta {
  const found = MENU_MUSIC_TRACKS.find((t) => t.id === id);
  if (!found) throw new Error(`未知菜单配乐：${id}`);
  return found;
}

/** 循环时长（秒）：小节 × 4 拍 × 60 / BPM */
export function getMenuMusicDuration(id: MenuMusicId, sampleRate: number = MENU_MUSIC_SAMPLE_RATE): number {
  const meta = getMenuMusicMeta(id);
  return loopSamplesFor(meta.bpm, meta.bars, sampleRate) / sampleRate;
}

/* ───────────────────────── 基础数学与 DSP ───────────────────────── */

function clampNum(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** 确定性伪随机数（mulberry32） */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function panGains(pan: number): [number, number] {
  const p = clampNum(pan, -1, 1);
  const a = ((p + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
}

function sawPoly(phase: number, dt: number): number {
  let v = 2 * phase - 1;
  if (dt > 0) {
    if (phase < dt) {
      const x = phase / dt;
      v -= x + x - x * x - 1;
    } else if (phase > 1 - dt) {
      const x = (phase - 1) / dt;
      v -= x * x + x + x + 1;
    }
  }
  return v;
}

function pulsePoly(phase: number, dt: number, duty: number): number {
  const shifted = phase + 1 - duty;
  const p2 = shifted >= 1 ? shifted - 1 : shifted;
  return (sawPoly(phase, dt) - sawPoly(p2, dt)) * 0.5;
}

function triWave(phase: number): number {
  return 1 - 4 * Math.abs(phase - 0.5);
}

/** 简单状态变量低通滤波器（Chamberlin SVF）；f = 2*sin(π*fc/sr)，damp = 1/Q */
class SVFLow {
  private low = 0;
  private band = 0;

  process(x: number, f: number, damp: number): number {
    const high = x - this.low - damp * this.band;
    this.band += f * high;
    this.low += f * this.band;
    return this.low;
  }
}

function cutoffToF(fc: number, sr: number): number {
  return 2 * Math.sin((Math.PI * clampNum(fc, 30, sr * 0.16)) / sr);
}

function adsrEnv(t: number, dur: number, attack: number, decay: number, sustain: number, release: number): number {
  if (t < 0) return 0;
  if (t < attack) return Math.sin((t / attack) * Math.PI * 0.5);
  if (t < attack + decay) {
    const k = (t - attack) / decay;
    return sustain + (1 - sustain) * Math.exp(-4 * k);
  }
  if (t < dur) return sustain;
  if (t < dur + release) return sustain * Math.cos(((t - dur) / release) * Math.PI * 0.5);
  return 0;
}

/** 三周期混音缓冲：音符写入 3 个完整循环周期，最后只截取中间周期，尾音 / 混响 / 延迟自然跨过循环接缝 */
class StereoMix {
  readonly sr: number;
  readonly loopSamples: number;
  readonly totalSamples: number;
  readonly left: Float32Array;
  readonly right: Float32Array;

  constructor(loopSamples: number, sr: number) {
    this.sr = sr;
    this.loopSamples = loopSamples;
    this.totalSamples = loopSamples * 3;
    this.left = new Float32Array(this.totalSamples);
    this.right = new Float32Array(this.totalSamples);
  }
}

/* ───────────────────────── 乐器：铺底 / 拨弦 / 钟琴 / 主奏 / 低音 ───────────────────────── */

interface PadOptions {
  wave?: 'saw' | 'tri' | 'glass' | 'sine';
  attack?: number;
  release?: number;
  cutoff?: number;
  damp?: number;
  detune?: number;
  spread?: number;
  sub?: number;
  lfoRate?: number;
  lfoDepth?: number;
}

/** 长音铺底和弦：每个音两条微失谐振荡器 + 低通 LFO + 可选低八度正弦 */
function addPad(mix: StereoMix, t: number, dur: number, notes: number[], vel: number, options: PadOptions = {}): void {
  const sr = mix.sr;
  const wave = options.wave ?? 'saw';
  const attack = options.attack ?? 0.9;
  const release = options.release ?? 1.5;
  const cutoff = options.cutoff ?? 520;
  const damp = options.damp ?? 0.85;
  const detune = options.detune ?? 7;
  const spread = options.spread ?? 0.7;
  const subLevel = options.sub ?? 0.2;
  const lfoRate = options.lfoRate ?? 0.08;
  const lfoDepth = options.lfoDepth ?? 0.2;
  const totalSamples = Math.ceil((dur + release) * sr);
  const n = notes.length;

  for (let i = 0; i < n; i += 1) {
    const baseFreq = midiToFreq(notes[i]);
    const notePan = n > 1 ? spread * (-0.72 + (1.44 * i) / (n - 1)) : 0;
    for (let v = 0; v < 2; v += 1) {
      const cents = v === 0 ? -detune : detune;
      const freq = baseFreq * Math.pow(2, cents / 1200);
      const dt = freq / sr;
      const pan = clampNum(notePan + (v === 0 ? -0.16 : 0.16) * spread, -1, 1);
      const [gl, gr] = panGains(pan);
      const phase0 = (i * 0.37 + v * 0.53) % 1;
      const lfoPhase = (i * 0.9 + v * 0.4) % (Math.PI * 2);
      for (let p = 0; p < 3; p += 1) {
        const base = p * mix.loopSamples + Math.round(t * sr);
        let phase = phase0;
        const filter = new SVFLow();
        let f = cutoffToF(cutoff, sr);
        for (let s = 0; s < totalSamples; s += 1) {
          const idx = base + s;
          if (idx >= mix.totalSamples) break;
          const tt = s / sr;
          const env = adsrEnv(tt, dur, attack, 0.4, 0.82, release);
          if (env <= 0 && tt > dur) break;
          if ((s & 63) === 0) {
            const lfo = 1 + lfoDepth * Math.sin(2 * Math.PI * lfoRate * (tt + t) + lfoPhase);
            f = cutoffToF(cutoff * lfo, sr);
          }
          let raw: number;
          if (wave === 'tri') raw = triWave(phase);
          else if (wave === 'sine') raw = Math.sin(2 * Math.PI * phase);
          else if (wave === 'glass') {
            raw = Math.sin(2 * Math.PI * phase) + 0.26 * Math.sin(4 * Math.PI * phase) + 0.1 * Math.sin(6 * Math.PI * phase);
          } else raw = sawPoly(phase, dt);
          const out = filter.process(raw, f, damp) * env * vel * 0.22;
          mix.left[idx] += out * gl;
          mix.right[idx] += out * gr;
          phase += dt;
          if (phase >= 1) phase -= 1;
        }
      }
    }
    if (subLevel > 0) {
      const freq = baseFreq * 0.5;
      const dt = freq / sr;
      const g = vel * subLevel * 0.1;
      for (let p = 0; p < 3; p += 1) {
        const base = p * mix.loopSamples + Math.round(t * sr);
        let phase = (i * 0.21) % 1;
        for (let s = 0; s < totalSamples; s += 1) {
          const idx = base + s;
          if (idx >= mix.totalSamples) break;
          const tt = s / sr;
          const env = adsrEnv(tt, dur, attack, 0.4, 0.82, release);
          if (env <= 0 && tt > dur) break;
          const out = Math.sin(2 * Math.PI * phase) * env * g;
          mix.left[idx] += out * 0.7071;
          mix.right[idx] += out * 0.7071;
          phase += dt;
          if (phase >= 1) phase -= 1;
        }
      }
    }
  }
}

interface PluckOptions {
  decay?: number;
  bright?: number;
  wave?: 'harp' | 'saw' | 'tri';
  pan?: number;
}

/** 拨弦 / 分解和弦：快起音 + 指数衰减 + 随时间收暗的低通 */
function addPluck(mix: StereoMix, t: number, freq: number, dur: number, vel: number, options: PluckOptions = {}): void {
  const sr = mix.sr;
  const decay = options.decay ?? 0.35;
  const bright = options.bright ?? 900;
  const wave = options.wave ?? 'harp';
  const [gl, gr] = panGains(options.pan ?? 0);
  const totalSamples = Math.ceil((dur + 0.14) * sr);
  const dt = freq / sr;
  const dt2 = dt * 1.004;

  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    let phase = 0;
    let phase2 = 0.27;
    const filter = new SVFLow();
    let f = cutoffToF(bright, sr);
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const amp = (1 - Math.exp(-tt / 0.003)) * Math.exp(-tt / decay) * (tt > dur ? Math.exp(-(tt - dur) / 0.05) : 1);
      if ((s & 31) === 0) {
        f = cutoffToF(bright * (0.55 + 0.45 * Math.exp(-tt / (decay * 0.6))), sr);
      }
      let raw: number;
      if (wave === 'saw') raw = sawPoly(phase, dt) * 0.8 + 0.25 * Math.sin(2 * Math.PI * phase2);
      else if (wave === 'tri') raw = triWave(phase) + 0.2 * Math.sin(2 * Math.PI * phase);
      else raw = triWave(phase) * 0.75 + 0.35 * sawPoly(phase2, dt2) * 0.5 + 0.15 * Math.sin(2 * Math.PI * phase);
      const out = filter.process(raw, f, 0.95) * amp * vel * 0.42;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
      phase += dt;
      if (phase >= 1) phase -= 1;
      phase2 += dt2;
      if (phase2 >= 1) phase2 -= 1;
    }
  }
}

interface BellOptions {
  ratio?: number;
  index?: number;
  decay?: number;
  pan?: number;
}

/** FM 钟琴 / 声纳回波：调制指数随时间衰减，带一个高八度泛音 */
function addBell(mix: StereoMix, t: number, freq: number, dur: number, vel: number, options: BellOptions = {}): void {
  const sr = mix.sr;
  const ratio = options.ratio ?? 2.0;
  const index = options.index ?? 1.1;
  const decay = options.decay ?? 1.2;
  const [gl, gr] = panGains(options.pan ?? 0);
  const totalSamples = Math.ceil(Math.min(dur + decay * 1.9, dur + 4) * sr);
  const dt = freq / sr;
  const dtM = (freq * ratio) / sr;

  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    let phase = 0;
    let phaseM = 0;
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const rel = tt > dur ? Math.exp(-(tt - dur) / (decay * 0.35)) : 1;
      if (tt > dur && rel < 0.002) break;
      const amp = (1 - Math.exp(-tt / 0.004)) * Math.exp(-tt / decay) * rel;
      const mod = Math.sin(2 * Math.PI * phaseM) * index * Math.exp(-tt / (decay * 0.3));
      const car = Math.sin(2 * Math.PI * phase + mod);
      const partial = 0.2 * Math.sin(4 * Math.PI * phase + mod * 0.5) * Math.exp(-tt / (decay * 0.5));
      const out = (car + partial) * amp * vel * 0.46;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
      phase += dt;
      if (phase >= 1) phase -= 1;
      phaseM += dtM;
      if (phaseM >= 1) phaseM -= 1;
    }
  }
}

interface LeadOptions {
  timbre?: 'horn' | 'reed' | 'brass' | 'glass';
  attack?: number;
  release?: number;
  cutoff?: number;
  vibRate?: number;
  vibDepth?: number;
  pan?: number;
}

/** 低音区主奏：号角 / 簧片 / 铜管 / 玻璃音色，带轻微颤音与低通 */
function addLead(mix: StereoMix, t: number, freq: number, dur: number, vel: number, options: LeadOptions = {}): void {
  const sr = mix.sr;
  const timbre = options.timbre ?? 'horn';
  const attack = options.attack ?? 0.1;
  const release = options.release ?? 0.4;
  const cutoff = options.cutoff ?? (timbre === 'reed' ? 1100 : timbre === 'glass' ? 1300 : 760);
  const vibRate = options.vibRate ?? 4.8;
  const vibDepth = options.vibDepth ?? (timbre === 'reed' ? 0.006 : 0.004);
  const [gl, gr] = panGains(options.pan ?? 0);
  const totalSamples = Math.ceil((dur + release + 0.05) * sr);

  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    let phase = 0;
    let phase2 = 0.41;
    const filter = new SVFLow();
    let f = cutoffToF(cutoff, sr);
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const env = adsrEnv(tt, dur, attack, 0.25, 0.8, release);
      if (env <= 0 && tt > dur) break;
      const vib = 1 + vibDepth * Math.sin(2 * Math.PI * vibRate * tt + 0.7) * Math.min(1, tt / 0.35);
      const dt = (freq * vib) / sr;
      if ((s & 63) === 0) {
        const open = 0.62 + 0.38 * Math.min(1, tt / Math.max(0.05, attack * 1.4));
        f = cutoffToF(cutoff * open, sr);
      }
      let raw: number;
      if (timbre === 'reed') raw = pulsePoly(phase, dt, 0.28) * 0.72 + Math.sin(2 * Math.PI * phase) * 0.34;
      else if (timbre === 'brass') raw = sawPoly(phase, dt) * 0.78 + Math.sin(2 * Math.PI * phase) * 0.36;
      else if (timbre === 'glass') {
        raw = Math.sin(2 * Math.PI * phase) + 0.28 * Math.sin(4 * Math.PI * phase) + 0.12 * Math.sin(6 * Math.PI * phase);
      } else raw = sawPoly(phase, dt) * 0.55 + triWave(phase) * 0.45 + Math.sin(2 * Math.PI * phase) * 0.28;
      const out = filter.process(raw, f, 0.86) * env * vel * 0.4;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
      phase += dt;
      if (phase >= 1) phase -= 1;
      phase2 += dt;
      if (phase2 >= 1) phase2 -= 1;
    }
  }
}

interface BassOptions {
  wave?: 'sine' | 'tri' | 'saw' | 'pulse';
  cutoff?: number;
  drive?: number;
  attack?: number;
  release?: number;
  pan?: number;
}

/** 低音：正弦 / 三角 / 锯齿 / 脉冲，带软削波驱动 */
function addBass(mix: StereoMix, t: number, freq: number, dur: number, vel: number, options: BassOptions = {}): void {
  const sr = mix.sr;
  const wave = options.wave ?? 'saw';
  const cutoff = options.cutoff ?? 520;
  const drive = options.drive ?? 0.2;
  const attack = options.attack ?? 0.006;
  const release = options.release ?? 0.08;
  const [gl, gr] = panGains(options.pan ?? 0);
  const totalSamples = Math.ceil((dur + release + 0.02) * sr);
  const dt = freq / sr;

  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    let phase = 0;
    const filter = new SVFLow();
    let f = cutoffToF(cutoff, sr);
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const env = adsrEnv(tt, dur, attack, 0.12, 0.84, release);
      if (env <= 0 && tt > dur) break;
      let raw: number;
      if (wave === 'sine') raw = Math.sin(2 * Math.PI * phase) + 0.22 * Math.sin(4 * Math.PI * phase);
      else if (wave === 'tri') raw = triWave(phase) * 0.8 + 0.35 * Math.sin(2 * Math.PI * phase);
      else if (wave === 'pulse') raw = pulsePoly(phase, dt, 0.32) * 0.75 + Math.sin(2 * Math.PI * phase) * 0.5;
      else raw = sawPoly(phase, dt) * 0.72 + Math.sin(2 * Math.PI * phase) * 0.55;
      if ((s & 31) === 0) f = cutoffToF(cutoff * (0.62 + 0.38 * Math.exp(-tt / 0.14)), sr);
      let out = filter.process(raw, f, 0.8);
      out = Math.tanh(out * (1 + drive * 1.8)) * env * vel * 0.24;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
      phase += dt;
      if (phase >= 1) phase -= 1;
    }
  }
}

/* ───────────────────────── 打击乐：心跳鼓 / 行进底鼓 / 边击 / 轻踩镲 ───────────────────────── */

interface KickOptions {
  pitch?: number;
  decay?: number;
  pan?: number;
  click?: number;
}

/** 低沉底鼓 / 心跳鼓：正弦音高快速下坠 + 低通噪声敲击 */
function addKick(mix: StereoMix, t: number, vel: number, options: KickOptions = {}): void {
  const sr = mix.sr;
  const pitch = options.pitch ?? 52;
  const decay = options.decay ?? 0.24;
  const click = options.click ?? 0.25;
  const [gl, gr] = panGains(options.pan ?? 0);
  const totalSamples = Math.ceil((decay * 5 + 0.08) * sr);
  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    const rnd = mulberry32(7309);
    let phase = 0;
    let lpNoise = 0;
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const f = pitch * 0.68 + pitch * 0.62 * Math.exp(-tt / 0.045);
      phase += f / sr;
      if (phase >= 1) phase -= 1;
      lpNoise += 0.05 * (rnd() * 2 - 1 - lpNoise);
      const body = Math.tanh(Math.sin(2 * Math.PI * phase) * 1.35) * Math.exp(-tt / decay);
      const thump = lpNoise * Math.exp(-tt / 0.055) * 1.4 + (rnd() * 2 - 1) * Math.exp(-tt / 0.003) * click * 0.3;
      const out = (body + thump) * (1 - Math.exp(-tt / 0.002)) * vel * 0.42;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

interface RimOptions {
  decay?: number;
  tone?: number;
  snap?: number;
  pan?: number;
}

/** 轻边击：带通噪声 + 低音体，音量克制，避免明亮军鼓感 */
function addRim(mix: StereoMix, t: number, vel: number, options: RimOptions = {}): void {
  const sr = mix.sr;
  const decay = options.decay ?? 0.075;
  const tone = options.tone ?? 168;
  const snap = options.snap ?? 0.3;
  const [gl, gr] = panGains(options.pan ?? 0);
  const totalSamples = Math.ceil((decay * 5 + 0.08) * sr);
  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    const rnd = mulberry32(7103);
    let lp = 0;
    let tonePhase = 0;
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const n = rnd() * 2 - 1;
      lp += 0.12 * (n - lp);
      const hp = n - lp;
      const nAmp = Math.exp(-tt / decay) * (1 - Math.exp(-tt / 0.0015));
      let body = 0;
      if (tone > 0) {
        tonePhase += tone / sr;
        if (tonePhase >= 1) tonePhase -= 1;
        body = Math.sin(2 * Math.PI * tonePhase) * Math.exp(-tt / 0.045) * 0.55;
      }
      const snapN = (rnd() * 2 - 1) * Math.exp(-tt / 0.004) * snap;
      const out = (hp * nAmp * 1.1 + body + snapN) * vel * 0.5;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

interface HatOptions {
  decay?: number;
  pan?: number;
  /** 低通截止（Hz）：压低高频占比 */
  cutoff?: number;
}

/** 轻踩镲 / 金属轻响：带通噪声经低通收暗，保持高频占比低于硬约束 */
function addHat(mix: StereoMix, t: number, vel: number, options: HatOptions = {}): void {
  const sr = mix.sr;
  const decay = options.decay ?? 0.03;
  const cutoff = options.cutoff ?? 2600;
  const [gl, gr] = panGains(options.pan ?? -0.22);
  const totalSamples = Math.ceil((decay * 5 + 0.03) * sr);
  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    const rnd = mulberry32(7703);
    let lp1 = 0;
    let lp2 = 0;
    let tone = 0;
    const f = cutoffToF(cutoff, sr);
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const n = rnd() * 2 - 1;
      lp1 += 0.35 * (n - lp1);
      const h1 = n - lp1;
      lp2 += 0.5 * (h1 - lp2);
      const band = h1 - lp2;
      tone += f * (band - tone);
      const env = (1 - Math.exp(-tt / 0.006)) * Math.exp(-tt / decay);
      const out = tone * env * vel * 0.5;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

/* ───────────────────────── 环境噪声床与持续低音 ───────────────────────── */

type NoiseBedKind = 'air' | 'hum' | 'static';

/** 连续环境噪声床：噪声与 LFO 以循环周期为周期，保证循环接缝严格连续 */
function addNoiseBed(mix: StereoMix, kind: NoiseBedKind, level: number, seed = 1): void {
  const sr = mix.sr;
  const n = mix.totalSamples;
  const loopSamples = mix.loopSamples;
  const loopDur = loopSamples / sr;
  const q = (hz: number): number => Math.max(1, Math.round(hz * loopDur)) / loopDur;
  let rndL = mulberry32(seed * 7919 + 11);
  let rndR = mulberry32(seed * 7919 + 97);
  const lpL = new SVFLow();
  const lpR = new SVFLow();
  let a1L = 0;
  let a1R = 0;

  for (let i = 0; i < n; i += 1) {
    if (i % loopSamples === 0) {
      rndL = mulberry32(seed * 7919 + 11);
      rndR = mulberry32(seed * 7919 + 97);
    }
    const tLocal = (i % loopSamples) / sr;
    const nl = rndL() * 2 - 1;
    const nr = rndR() * 2 - 1;
    let outL = 0;
    let outR = 0;
    if (kind === 'air') {
      // 低频空气感底噪：缓慢起伏的 260–520Hz 低通噪声
      const swell = 0.6 + 0.4 * Math.sin(2 * Math.PI * q(0.08) * tLocal + 0.8 * Math.sin(2 * Math.PI * q(0.03) * tLocal));
      const fc = 260 + 240 * (0.5 + 0.5 * Math.sin(2 * Math.PI * q(0.05) * tLocal + 1.1));
      const f = cutoffToF(fc, sr);
      a1L += 0.02 * (lpL.process(nl, f, 0.9) - a1L);
      a1R += 0.02 * (lpR.process(nr, f, 0.9) - a1R);
      outL = a1L * swell * 2.4;
      outR = a1R * swell * 2.4;
    } else if (kind === 'hum') {
      // 机库嗡鸣：50 / 100Hz 机械嗡鸣 + 低通隆隆声
      const swell = 0.62 + 0.38 * Math.sin(2 * Math.PI * q(0.06) * tLocal + 1.2);
      const f = cutoffToF(150, sr);
      const l = lpL.process(lpL.process(nl, f, 1.05), f, 1.05);
      const r = lpR.process(lpR.process(nr, f, 1.05), f, 1.05);
      const hum = Math.sin(2 * Math.PI * q(50) * tLocal) * 0.5 + Math.sin(2 * Math.PI * q(100) * tLocal) * 0.26;
      outL = l * swell * 5.2 + hum * 0.075;
      outR = r * swell * 5.2 + hum * 0.075;
    } else {
      // 静室底噪：极轻的低通空气噪声
      const swell = 0.75 + 0.25 * Math.sin(2 * Math.PI * q(0.05) * tLocal + 2.0);
      const f = cutoffToF(420, sr);
      a1L += 0.03 * (lpL.process(nl, f, 0.9) - a1L);
      a1R += 0.03 * (lpR.process(nr, f, 0.9) - a1R);
      outL = a1L * swell * 2.0;
      outR = a1R * swell * 2.0;
    }
    mix.left[i] += outL * level;
    mix.right[i] += outR * level;
  }
}

interface DroneOptions {
  detune?: number;
  lfoRate?: number;
  lfoDepth?: number;
}

/** 持续低音：两只微失谐正弦 + 缓慢呼吸 LFO（频率与 LFO 都量化到整数个循环周期，保证严格周期） */
function addDrone(mix: StereoMix, freq: number, level: number, options: DroneOptions = {}): void {
  const sr = mix.sr;
  const detune = options.detune ?? 5;
  const loopSamples = mix.loopSamples;
  const loopDur = loopSamples / sr;
  const lfoRate = Math.max(1, Math.round((options.lfoRate ?? 0.06) * loopDur)) / loopDur;
  const lfoDepth = options.lfoDepth ?? 0.25;
  const qf = (hz: number): number => Math.max(1, Math.round(hz * loopDur)) / loopDur;
  const fL = qf(freq * Math.pow(2, -detune / 1200));
  const fR = qf(freq * Math.pow(2, detune / 1200));
  let phL = 0;
  let phR = 0.37;
  const dtL = fL / sr;
  const dtR = fR / sr;
  for (let i = 0; i < mix.totalSamples; i += 1) {
    const tLocal = (i % loopSamples) / sr;
    const breathe = 1 - lfoDepth * 0.5 * (1 - Math.sin(2 * Math.PI * lfoRate * tLocal));
    const v = Math.sin(2 * Math.PI * phL) * 0.7 + Math.sin(2 * Math.PI * phR) * 0.7;
    const out = v * breathe * level * 0.5;
    mix.left[i] += out;
    mix.right[i] += out;
    phL += dtL;
    if (phL >= 1) phL -= 1;
    phR += dtR;
    if (phR >= 1) phR -= 1;
  }
}

/* ───────────────────────── 总线效果：混响 / 乒乓延迟 / 收尾 ───────────────────────── */

function applyReverb(mix: StereoMix, wet: number, decaySec: number, size = 1): void {
  if (wet <= 0) return;
  const sr = mix.sr;
  const n = mix.totalSamples;
  const combBase = [1116, 1188, 1277, 1356];
  const allpassBase = [556, 441];
  const scale = (size * sr) / 44100;
  const wetL = new Float32Array(n);
  const wetR = new Float32Array(n);

  const processChannel = (input: Float32Array, out: Float32Array, offset: number): void => {
    const combs = combBase.map((d) => {
      const len = Math.max(1, Math.round(d * scale)) + offset;
      return { buf: new Float32Array(len), pos: 0, lp: 0, g: Math.pow(10, (-3 * (len / sr)) / decaySec) };
    });
    const aps = allpassBase.map((d) => {
      const len = Math.max(1, Math.round(d * scale)) + offset;
      return { buf: new Float32Array(len), pos: 0 };
    });
    for (let i = 0; i < n; i += 1) {
      const x = input[i];
      let acc = 0;
      for (const c of combs) {
        const y = c.buf[c.pos];
        c.lp = y * 0.72 + c.lp * 0.28;
        c.buf[c.pos] = x + c.lp * c.g;
        c.pos += 1;
        if (c.pos >= c.buf.length) c.pos = 0;
        acc += y;
      }
      let v = acc * 0.25;
      for (const ap of aps) {
        const bufOut = ap.buf[ap.pos];
        const y = -v + bufOut;
        ap.buf[ap.pos] = v + bufOut * 0.5;
        ap.pos += 1;
        if (ap.pos >= ap.buf.length) ap.pos = 0;
        v = y;
      }
      out[i] = v;
    }
  };

  processChannel(mix.left, wetL, 0);
  processChannel(mix.right, wetR, 23);
  for (let i = 0; i < n; i += 1) {
    mix.left[i] += wetL[i] * wet;
    mix.right[i] += wetR[i] * wet;
  }
}

function applyPingPongDelay(mix: StereoMix, timeSec: number, feedback: number, wet: number, damp = 0.5): void {
  if (wet <= 0) return;
  const sr = mix.sr;
  const delay = Math.max(1, Math.round(timeSec * sr));
  const dl = new Float32Array(delay);
  const dr = new Float32Array(delay);
  let pos = 0;
  let lp = 0;
  for (let i = 0; i < mix.totalSamples; i += 1) {
    const inMono = (mix.left[i] + mix.right[i]) * 0.5;
    const readL = dl[pos];
    const readR = dr[pos];
    lp += damp * (readR - lp);
    dl[pos] = inMono + lp * feedback;
    dr[pos] = readL;
    mix.left[i] += readR * wet;
    mix.right[i] += readL * wet;
    pos += 1;
    if (pos >= delay) pos = 0;
  }
}

/**
 * 截取中间周期、去直流、可选主总线低通、归一化到目标峰值
 * @param lowpassHz 主总线一阶低通截止（Hz；0 = 不启用），用于把频谱质心与高频占比压在约束内
 * @param drive 软饱和驱动量（0 = 线性）
 */
function finalizeLoop(
  mix: StereoMix,
  targetPeak: number,
  drive = 0,
  lowpassHz = 0,
): { left: Float32Array; right: Float32Array; duration: number } {
  const sr = mix.sr;
  const L = mix.loopSamples;
  // 一阶高通去直流（在完整三周期流上做，避免截取点出现滤波瞬态）
  const aHp = 1 - Math.exp((-2 * Math.PI * 22) / sr);
  let hpL = 0;
  let hpR = 0;
  // 主总线一阶低通
  const aLp = lowpassHz > 0 ? 1 - Math.exp((-2 * Math.PI * lowpassHz) / sr) : 0;
  let lpL = 0;
  let lpR = 0;
  for (let i = 0; i < mix.totalSamples; i += 1) {
    hpL += aHp * (mix.left[i] - hpL);
    let l = mix.left[i] - hpL;
    hpR += aHp * (mix.right[i] - hpR);
    let r = mix.right[i] - hpR;
    if (aLp > 0) {
      lpL += aLp * (l - lpL);
      lpR += aLp * (r - lpR);
      l = lpL;
      r = lpR;
    }
    mix.left[i] = l;
    mix.right[i] = r;
  }
  const left = new Float32Array(L);
  const right = new Float32Array(L);
  left.set(mix.left.subarray(L, 2 * L));
  right.set(mix.right.subarray(L, 2 * L));
  let peak = 0;
  for (let i = 0; i < L; i += 1) {
    const al = Math.abs(left[i]);
    const ar = Math.abs(right[i]);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  const norm = peak > 1e-9 ? 1 / peak : 1;
  if (drive > 0) {
    const normTanh = Math.tanh(drive);
    for (let i = 0; i < L; i += 1) {
      left[i] = (Math.tanh(left[i] * norm * drive) / normTanh) * targetPeak;
      right[i] = (Math.tanh(right[i] * norm * drive) / normTanh) * targetPeak;
    }
  } else {
    const k = norm * targetPeak;
    for (let i = 0; i < L; i += 1) {
      left[i] *= k;
      right[i] *= k;
    }
  }
  return { left, right, duration: L / sr };
}

/* ───────────────────────── 乐谱上下文 ───────────────────────── */

interface ScoreCtx {
  mix: StereoMix;
  sr: number;
  bpm: number;
  bars: number;
  /** 每拍秒数 */
  beat: number;
  /** 每小节秒数（4 拍） */
  bar: number;
  loopDur: number;
}

function loopSamplesFor(bpm: number, bars: number, sampleRate: number): number {
  return Math.round(((bars * 4 * 60) / bpm) * sampleRate);
}

/* ───────────────────────── 主菜单：沙盘待命（D 弗里几亚 · 84 BPM） ───────────────────────── */

function composeHome(ctx: ScoreCtx): void {
  const { mix, beat, bar } = ctx;
  // 2 小节一换：Dm – Eb – Dm – Cm（弗里几亚 i – bII – i – bVII）
  const chords: ReadonlyArray<{ root: number; pad: readonly number[] }> = [
    { root: 38, pad: [50, 53, 57] }, // Dm: D2 | D3 F3 A3
    { root: 39, pad: [51, 55, 58] }, // Eb: Eb2 | Eb3 G3 Bb3
    { root: 38, pad: [50, 53, 57] }, // Dm
    { root: 36, pad: [48, 51, 55] }, // Cm: C2 | C3 Eb3 G3
  ];
  for (let k = 0; k < 4; k += 1) {
    const c = chords[k];
    const t0 = k * 2 * bar;
    addPad(mix, t0, 2 * bar, [...c.pad], 0.78, {
      wave: 'saw',
      attack: 1.5,
      release: 2.2,
      cutoff: 820,
      sub: 0.14,
      lfoRate: 0.07,
      lfoDepth: 0.22,
    });
    for (let b = 0; b < 2; b += 1) {
      const tb = t0 + b * bar;
      // 脉冲低音：正拍长音 + 第 3 拍后半轻点
      addBass(mix, tb, midiToFreq(c.root), 1.7 * beat, 0.9, { wave: 'saw', cutoff: 430, drive: 0.24 });
      addBass(mix, tb + 2.5 * beat, midiToFreq(c.root), 0.85 * beat, 0.6, { wave: 'saw', cutoff: 380, drive: 0.2 });
      // 八分分解拨弦（低中音区）
      const tones = [c.pad[0] + 12, c.pad[2], c.pad[1] + 12, c.pad[0] + 12, c.pad[2] + 12, c.pad[1] + 12, c.pad[2], c.pad[0] + 12];
      for (let i = 0; i < 8; i += 1) {
        addPluck(mix, tb + i * 0.5 * beat, midiToFreq(tones[i]), 0.42 * beat, i % 4 === 0 ? 0.5 : 0.36, {
          decay: 0.3,
          bright: 1000,
          wave: 'harp',
          pan: i % 2 === 0 ? -0.28 : 0.28,
        });
      }
      // 心跳鼓：正拍 + 第 3 拍后半
      addKick(mix, tb, 0.62, { pitch: 50, decay: 0.26, click: 0.18 });
      addKick(mix, tb + 2.5 * beat, 0.34, { pitch: 48, decay: 0.22, click: 0.1 });
    }
    // 稀疏钟琴动机（每 2 小节 2 个音）
    const motif = [
      [1.5, 69],
      [5.25, 65],
      [9.5, 70],
      [13.25, 67],
      [17.5, 69],
      [21.25, 62],
      [25.5, 67],
      [29.25, 63],
    ] as const;
    for (const [b, midi] of motif) {
      const tNote = t0 + (b - k * 8) * beat;
      if (b < k * 8 || b >= (k + 1) * 8) continue;
      addBell(mix, tNote, midiToFreq(midi), 0.5, 0.56, { ratio: 2.0, index: 1.0, decay: 1.15, pan: midi % 2 === 0 ? -0.32 : 0.32 });
    }
    // 远声纳回波：每 2 小节第 4 拍
    addBell(mix, t0 + 3 * beat, midiToFreq(57), 0.3, 0.42, { ratio: 1.5, index: 0.8, decay: 1.6, pan: 0.42 });
  }
  // D 持续低音 + 空气底噪
  addDrone(mix, midiToFreq(38), 0.18, { detune: 5, lfoRate: 0.06, lfoDepth: 0.28 });
  addNoiseBed(mix, 'air', 0.16, 11);
}

/* ───────────────────────── 匹配对战：搜寻信号（A 小调 + 弗里几亚 b2 · 112 BPM） ───────────────────────── */

function composeMatch(ctx: ScoreCtx): void {
  const { mix, beat, bar } = ctx;
  // 2 小节一换：Am – Bb – Am – Gm
  const chords: ReadonlyArray<{ root: number; pad: readonly number[]; arp: readonly number[] }> = [
    { root: 45, pad: [45, 52, 57, 60], arp: [57, 60, 64, 60, 57, 64, 60, 64] }, // Am: A2 | A2 E3 A3 C4
    { root: 46, pad: [46, 53, 58, 62], arp: [58, 62, 65, 62, 58, 65, 62, 65] }, // Bb: Bb2 | Bb2 F3 Bb3 D4
    { root: 45, pad: [45, 52, 57, 60], arp: [57, 60, 64, 60, 57, 64, 60, 64] }, // Am
    { root: 43, pad: [43, 50, 55, 58], arp: [55, 58, 62, 58, 55, 62, 58, 62] }, // Gm: G2 | G2 D3 G3 Bb3
  ];
  const bassAccent = [0.9, 0.48, 0.64, 0.48, 0.82, 0.48, 0.64, 0.52] as const;
  for (let k = 0; k < 4; k += 1) {
    const c = chords[k];
    const t0 = k * 2 * bar;
    addPad(mix, t0, 2 * bar, [...c.pad], 0.68, {
      wave: 'saw',
      attack: 0.8,
      release: 1.2,
      cutoff: 1250,
      sub: 0.1,
      lfoRate: 0.11,
      lfoDepth: 0.24,
    });
    for (let b = 0; b < 2; b += 1) {
      const tb = t0 + b * bar;
      // 脉冲低音固定音型（八分）
      for (let i = 0; i < 8; i += 1) {
        addBass(mix, tb + i * 0.5 * beat, midiToFreq(c.root), 0.4 * beat, bassAccent[i], {
          wave: 'saw',
          cutoff: 470,
          drive: 0.3,
        });
      }
      // 十六分合成拨弦（搜寻感）
      for (let i = 0; i < 16; i += 1) {
        const note = c.arp[i % 8];
        addPluck(mix, tb + i * 0.25 * beat, midiToFreq(note), 0.16 * beat, i % 4 === 0 ? 0.54 : i % 2 === 0 ? 0.42 : 0.32, {
          decay: 0.14,
          bright: 1900,
          wave: 'saw',
          pan: i % 2 === 0 ? -0.3 : 0.3,
        });
      }
      // 破碎底鼓：0 / 1.5 / 2.5 拍
      addKick(mix, tb, 0.78, { pitch: 50, decay: 0.2, click: 0.24 });
      addKick(mix, tb + 1.5 * beat, 0.5, { pitch: 49, decay: 0.18, click: 0.18 });
      addKick(mix, tb + 2.5 * beat, 0.66, { pitch: 50, decay: 0.19, click: 0.2 });
      if (b === 1) addKick(mix, tb + 3.75 * beat, 0.36, { pitch: 48, decay: 0.16, click: 0.14 });
      // 轻边击：2 / 4 拍 + 末尾弱拍
      addRim(mix, tb + 1 * beat, 0.56, { decay: 0.07, tone: 172, snap: 0.3 });
      addRim(mix, tb + 3 * beat, 0.62, { decay: 0.08, tone: 172, snap: 0.32 });
      if (b === 1) addRim(mix, tb + 3.75 * beat, 0.26, { decay: 0.05, tone: 180, snap: 0.2 });
      // 低通轻踩镲：八分反拍
      for (let i = 0; i < 8; i += 1) {
        addHat(mix, tb + (i + 0.5) * 0.5 * beat, i % 2 === 0 ? 0.25 : 0.16, { decay: 0.022, cutoff: 3000, pan: i % 2 === 0 ? -0.24 : 0.24 });
      }
    }
    // 声纳钟琴：每 2 小节 2 个回波音
    addBell(mix, t0 + 0.5 * beat, midiToFreq(k % 2 === 0 ? 69 : 67), 0.4, 0.62, { ratio: 1.5, index: 1.25, decay: 1.4, pan: -0.38 });
    addBell(mix, t0 + 4.5 * beat, midiToFreq(k % 2 === 0 ? 64 : 62), 0.4, 0.52, { ratio: 1.5, index: 1.1, decay: 1.3, pan: 0.38 });
  }
  addDrone(mix, midiToFreq(33), 0.12, { detune: 6, lfoRate: 0.07, lfoDepth: 0.3 });
  addNoiseBed(mix, 'air', 0.12, 23);
}

/* ───────────────────────── 人机对战：铁幕推演（E 弗里几亚 · 96 BPM） ───────────────────────── */

function composeBot(ctx: ScoreCtx): void {
  const { mix, beat, bar } = ctx;
  // 2 小节一换：Em – F – Em – Dm
  const chords: ReadonlyArray<{ root: number; pad: readonly number[]; arp: readonly number[] }> = [
    { root: 40, pad: [52, 55, 59], arp: [52, 59, 64, 59] }, // Em: E2 | E3 G3 B3
    { root: 41, pad: [53, 57, 60], arp: [53, 60, 65, 60] }, // F: F2 | F3 A3 C4
    { root: 40, pad: [52, 55, 59], arp: [52, 59, 64, 59] }, // Em
    { root: 38, pad: [50, 53, 57], arp: [50, 57, 62, 57] }, // Dm: D2 | D3 F3 A3
  ];
  // 低音区铜管主题（按 2 小节乐句，单位为拍：[起始拍, midi, 时值拍]）
  const phrases: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
    [
      [0, 52, 1.5], [1.5, 53, 0.5], [2, 52, 1.5], [4, 50, 1.5], [5.5, 52, 0.5], [6, 47, 1.6],
    ],
    [
      [0, 53, 1.5], [1.5, 55, 0.5], [2, 53, 1.5], [4, 52, 1.5], [5.5, 53, 0.5], [6, 48, 1.6],
    ],
    [
      [0, 52, 1.5], [1.5, 55, 0.5], [2, 53, 1.5], [4, 52, 2.0], [6, 47, 1.6],
    ],
    [
      [0, 50, 1.5], [1.5, 53, 0.5], [2, 52, 1.5], [4, 50, 1.6], [5.75, 45, 0.9], [6.75, 47, 1.0],
    ],
  ];
  const bassAccent = [1, 0.52, 0.68, 0.52, 0.9, 0.52, 0.68, 0.56] as const;
  for (let k = 0; k < 4; k += 1) {
    const c = chords[k];
    const t0 = k * 2 * bar;
    addPad(mix, t0, 2 * bar, [...c.pad], 0.66, {
      wave: 'saw',
      attack: 1.0,
      release: 1.6,
      cutoff: 850,
      sub: 0.16,
      lfoRate: 0.09,
      lfoDepth: 0.2,
    });
    for (const [b, midi, durBeats] of phrases[k]) {
      addLead(mix, t0 + b * beat, midiToFreq(midi), durBeats * beat, 0.68, {
        timbre: 'brass',
        attack: 0.1,
        release: 0.35,
        cutoff: 900,
        vibDepth: 0.0035,
        pan: -0.08,
      });
    }
    for (let b = 0; b < 2; b += 1) {
      const tb = t0 + b * bar;
      // 机械八分低音
      for (let i = 0; i < 8; i += 1) {
        addBass(mix, tb + i * 0.5 * beat, midiToFreq(c.root), 0.4 * beat, bassAccent[i], {
          wave: 'saw',
          cutoff: 520,
          drive: 0.4,
        });
      }
      // 机械四分分解拨弦
      for (let i = 0; i < 4; i += 1) {
        addPluck(mix, tb + i * beat, midiToFreq(c.arp[i]), 0.4 * beat, 0.4, {
          decay: 0.24,
          bright: 1000,
          wave: 'saw',
          pan: i % 2 === 0 ? -0.26 : 0.26,
        });
      }
      // 行进底鼓：0 / 1.75 / 2 / 3.5
      addKick(mix, tb, 0.9, { pitch: 52, decay: 0.22, click: 0.22 });
      addKick(mix, tb + 1.75 * beat, 0.56, { pitch: 50, decay: 0.18, click: 0.16 });
      addKick(mix, tb + 2 * beat, 0.86, { pitch: 52, decay: 0.22, click: 0.2 });
      addKick(mix, tb + 3.5 * beat, 0.6, { pitch: 50, decay: 0.18, click: 0.16 });
      // 边击：1 / 3 拍 + 弱拍
      addRim(mix, tb + 1 * beat, 0.5, { decay: 0.075, tone: 166, snap: 0.3 });
      addRim(mix, tb + 3 * beat, 0.56, { decay: 0.08, tone: 166, snap: 0.32 });
      addRim(mix, tb + 2.75 * beat, 0.28, { decay: 0.055, tone: 174, snap: 0.2 });
      // 低通踩镲：十六分极轻
      for (let i = 0; i < 16; i += 1) {
        if (i % 4 === 2) continue;
        addHat(mix, tb + i * 0.25 * beat, i % 4 === 0 ? 0.13 : 0.075, { decay: 0.02, cutoff: 2300, pan: -0.2 });
      }
    }
    // 稀疏钟琴点缀
    addBell(mix, t0 + 3.5 * beat, midiToFreq(k % 2 === 0 ? 71 : 65), 0.35, 0.42, { ratio: 1.5, index: 0.9, decay: 1.2, pan: 0.34 });
    addBell(mix, t0 + 7.5 * beat, midiToFreq(k % 2 === 0 ? 64 : 60), 0.35, 0.38, { ratio: 1.5, index: 0.85, decay: 1.1, pan: -0.34 });
  }
  addDrone(mix, midiToFreq(40), 0.26, { detune: 5, lfoRate: 0.06, lfoDepth: 0.26 });
  addNoiseBed(mix, 'hum', 0.1, 37);
}

/* ───────────────────────── 坦克库：机库低鸣（G 小调 · 76 BPM） ───────────────────────── */

function composeGarage(ctx: ScoreCtx): void {
  const { mix, beat, bar } = ctx;
  // 2 小节一换：Gm – Eb – Cm – Dm
  const chords: ReadonlyArray<{ root: number; pad: readonly number[]; arp: readonly number[] }> = [
    { root: 43, pad: [55, 58, 62], arp: [55, 62, 67, 62] }, // Gm: G2 | G3 Bb3 D4
    { root: 39, pad: [51, 55, 58], arp: [51, 58, 63, 58] }, // Eb: Eb2 | Eb3 G3 Bb3
    { root: 36, pad: [48, 51, 55], arp: [48, 55, 60, 55] }, // Cm: C2 | C3 Eb3 G3
    { root: 38, pad: [50, 53, 57], arp: [50, 57, 62, 57] }, // Dm: D2 | D3 F3 A3
  ];
  for (let k = 0; k < 4; k += 1) {
    const c = chords[k];
    const t0 = k * 2 * bar;
    addPad(mix, t0, 2 * bar, [...c.pad], 0.76, {
      wave: 'saw',
      attack: 1.7,
      release: 2.4,
      cutoff: 780,
      sub: 0.14,
      lfoRate: 0.06,
      lfoDepth: 0.22,
    });
    for (let b = 0; b < 2; b += 1) {
      const tb = t0 + b * bar;
      // 慢速低音：正拍长音 + 第 3 拍后半
      addBass(mix, tb, midiToFreq(c.root), 2.2 * beat, 0.84, { wave: 'saw', cutoff: 420, drive: 0.2 });
      addBass(mix, tb + 2.5 * beat, midiToFreq(c.root), 1.1 * beat, 0.56, { wave: 'saw', cutoff: 380, drive: 0.16 });
      // 缓慢四分分解拨弦
      for (let i = 0; i < 4; i += 1) {
        addPluck(mix, tb + i * beat, midiToFreq(c.arp[i]), 0.8 * beat, i === 0 ? 0.5 : 0.4, {
          decay: 0.5,
          bright: 880,
          wave: 'harp',
          pan: i % 2 === 0 ? -0.28 : 0.28,
        });
      }
      // 软心跳鼓
      addKick(mix, tb, 0.46, { pitch: 48, decay: 0.28, click: 0.12 });
      if (b === 1) addKick(mix, tb + 2.5 * beat, 0.28, { pitch: 46, decay: 0.24, click: 0.08 });
      // 稀疏扳手轻响（每小节 1 声，低通收暗）
      addHat(mix, tb + 3.25 * beat, 0.2, { decay: 0.035, cutoff: 2200, pan: b === 0 ? 0.32 : -0.32 });
    }
    // 金属共振钟琴（非谐波比率，每 2 小节 2 声）
    addBell(mix, t0 + 2.5 * beat, midiToFreq(k % 2 === 0 ? 62 : 63), 0.5, 0.42, { ratio: 1.41, index: 0.9, decay: 1.8, pan: -0.36 });
    addBell(mix, t0 + 6.5 * beat, midiToFreq(k % 2 === 0 ? 67 : 70), 0.5, 0.38, { ratio: 1.41, index: 0.85, decay: 1.7, pan: 0.36 });
  }
  // G 五度持续低鸣（G2 + D3）+ 机库嗡鸣
  addDrone(mix, midiToFreq(43), 0.25, { detune: 5, lfoRate: 0.05, lfoDepth: 0.26 });
  addDrone(mix, midiToFreq(50), 0.08, { detune: 7, lfoRate: 0.07, lfoDepth: 0.3 });
  addNoiseBed(mix, 'hum', 0.2, 53);
}

/* ───────────────────────── 设置：校准静室（C 小调 · 72 BPM） ───────────────────────── */

function composeSettings(ctx: ScoreCtx): void {
  const { mix, beat, bar } = ctx;
  // 2 小节一换：Cm – Ab – Fm – Cm
  const chords: ReadonlyArray<{ root: number; pad: readonly number[]; bell: readonly [number, number] }> = [
    { root: 36, pad: [48, 51, 55], bell: [67, 63] }, // Cm: C2 | C3 Eb3 G3
    { root: 44, pad: [56, 60, 63], bell: [68, 65] }, // Ab: Ab2 | Ab3 C4 Eb4
    { root: 41, pad: [53, 56, 60], bell: [65, 60] }, // Fm: F2 | F3 Ab3 C4
    { root: 36, pad: [48, 55, 62], bell: [67, 63] }, // Cm(add9): C2 | C3 G3 D4
  ];
  for (let k = 0; k < 4; k += 1) {
    const c = chords[k];
    const t0 = k * 2 * bar;
    addPad(mix, t0, 2 * bar, [...c.pad], 0.6, {
      wave: 'glass',
      attack: 2.0,
      release: 2.6,
      cutoff: 600,
      sub: 0.24,
      lfoRate: 0.05,
      lfoDepth: 0.2,
    });
    for (let b = 0; b < 2; b += 1) {
      const tb = t0 + b * bar;
      // 稀疏低音
      addBass(mix, tb, midiToFreq(c.root), 2.4 * beat, 0.95, { wave: 'saw', cutoff: 460, drive: 0.16 });
      addBass(mix, tb + 3 * beat, midiToFreq(c.root), 0.7 * beat, 0.7, { wave: 'saw', cutoff: 440, drive: 0.14 });
      // 每拍校准轻响（极轻，像仪表自检）
      for (let i = 0; i < 4; i += 1) {
        addHat(mix, tb + i * beat, i === 0 ? 0.1 : 0.06, { decay: 0.026, cutoff: 1900, pan: i % 2 === 0 ? -0.2 : 0.2 });
      }
      // 两音轻拨弦
      addPluck(mix, tb + 1.5 * beat, midiToFreq(c.pad[0] + 12), 0.7 * beat, 0.26, { decay: 0.45, bright: 680, wave: 'harp', pan: -0.26 });
      addPluck(mix, tb + 2.5 * beat, midiToFreq(c.pad[2]), 0.7 * beat, 0.22, { decay: 0.45, bright: 660, wave: 'harp', pan: 0.26 });
    }
    // 稀疏玻璃钟琴
    addBell(mix, t0 + 1 * beat, midiToFreq(c.bell[0]), 0.5, 0.38, { ratio: 2.0, index: 0.85, decay: 1.7, pan: -0.3 });
    addBell(mix, t0 + 5.5 * beat, midiToFreq(c.bell[1]), 0.5, 0.34, { ratio: 2.0, index: 0.8, decay: 1.6, pan: 0.3 });
    // 每 2 小节一次极轻低鼓
    addKick(mix, t0, 0.42, { pitch: 46, decay: 0.3, click: 0.06 });
  }
  addDrone(mix, midiToFreq(36), 0.4, { detune: 4, lfoRate: 0.05, lfoDepth: 0.24 });
  addNoiseBed(mix, 'static', 0.12, 71);
}

/* ───────────────────────── 曲目计划与渲染入口 ───────────────────────── */

interface TrackPlan {
  compose: (ctx: ScoreCtx) => void;
  delay: { timeBeats: number; feedback: number; wet: number; damp: number };
  reverb: { wet: number; decay: number; size: number };
  targetPeak: number;
  drive: number;
  /** 主总线一阶低通（Hz；0 = 关闭） */
  lowpassHz: number;
}

const TRACK_PLANS: Readonly<Record<MenuMusicId, TrackPlan>> = {
  home: {
    compose: composeHome,
    delay: { timeBeats: 0.75, feedback: 0.32, wet: 0.16, damp: 0.55 },
    reverb: { wet: 0.28, decay: 2.6, size: 1.1 },
    targetPeak: 0.84,
    drive: 0.9,
    lowpassHz: 3000,
  },
  match: {
    compose: composeMatch,
    delay: { timeBeats: 0.75, feedback: 0.36, wet: 0.18, damp: 0.6 },
    reverb: { wet: 0.22, decay: 2.2, size: 1.0 },
    targetPeak: 0.84,
    drive: 1.0,
    lowpassHz: 3600,
  },
  bot: {
    compose: composeBot,
    delay: { timeBeats: 0.75, feedback: 0.3, wet: 0.14, damp: 0.55 },
    reverb: { wet: 0.2, decay: 2.0, size: 1.0 },
    targetPeak: 0.84,
    drive: 1.0,
    lowpassHz: 3400,
  },
  garage: {
    compose: composeGarage,
    delay: { timeBeats: 0.75, feedback: 0.3, wet: 0.16, damp: 0.6 },
    reverb: { wet: 0.3, decay: 2.8, size: 1.15 },
    targetPeak: 0.84,
    drive: 0.85,
    lowpassHz: 2800,
  },
  settings: {
    compose: composeSettings,
    delay: { timeBeats: 1.0, feedback: 0.3, wet: 0.15, damp: 0.6 },
    reverb: { wet: 0.32, decay: 3.0, size: 1.15 },
    targetPeak: 0.82,
    drive: 0.8,
    lowpassHz: 2800,
  },
};

/** 离线渲染某首菜单配乐（无缝循环，立体声，Float32） */
export function renderMenuMusic(id: MenuMusicId, sampleRate: number = MENU_MUSIC_SAMPLE_RATE): RenderedMenuMusic {
  const meta = getMenuMusicMeta(id);
  const plan = TRACK_PLANS[id];
  const bpm = meta.bpm;
  const bars = meta.bars;
  const loopSamples = loopSamplesFor(bpm, bars, sampleRate);
  const loopDur = loopSamples / sampleRate;
  const beat = 60 / bpm;
  const mix = new StereoMix(loopSamples, sampleRate);
  const ctx: ScoreCtx = { mix, sr: sampleRate, bpm, bars, beat, bar: beat * 4, loopDur };
  plan.compose(ctx);
  applyPingPongDelay(mix, plan.delay.timeBeats * beat, plan.delay.feedback, plan.delay.wet, plan.delay.damp);
  applyReverb(mix, plan.reverb.wet, plan.reverb.decay, plan.reverb.size);
  const out = finalizeLoop(mix, plan.targetPeak, plan.drive, plan.lowpassHz);
  return {
    left: out.left,
    right: out.right,
    sampleRate,
    duration: out.duration,
    bpm,
    bars,
    id,
  };
}
