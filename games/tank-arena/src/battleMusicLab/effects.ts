/**
 * 战斗音乐重设计 · 总线效果与收尾（纯 TypeScript）
 *
 *  - applyPingPongDelay：乒乓延迟（左→右→左回声，反馈路径带阻尼与低切）
 *  - applyReverb：Freeverb 风格 6 梳状 + 3 全通混响，只计算中间周期所需的稳态段（节省 2/3 算力），
 *    支持 gated 模式（门限混响，80 年代军鼓神器）与低/高切
 *  - finalizeLoop：三周期高通（去直流/次低频）→ 截取中间周期 → 循环侧链泵感 → 归一化 + tanh 软削波
 */

import {
  OnePoleHP,
  OnePoleLP,
  StereoMix,
  TAU,
  clampNum,
  panGains,
} from './dsp';

export interface DelayOptions {
  /** 延迟时间（秒），通常取附点八分或一拍 */
  delaySec: number;
  /** 湿声电平（相对干声） */
  wet?: number;
  /** 反馈量 0..0.85 */
  feedback?: number;
  /** 反馈路径低通时间常数对应截止频率（Hz） */
  dampFc?: number;
  /** 输入低切（Hz），避免把低频贝斯送进延迟 */
  lowCut?: number;
}

/** 乒乓延迟：原地把湿声叠加到三周期混音中 */
export function applyPingPongDelay(mix: StereoMix, opts: DelayOptions): void {
  const sr = mix.sr;
  const delay = Math.max(1, Math.round(opts.delaySec * sr));
  const wet = opts.wet ?? 0.28;
  const feedback = clampNum(opts.feedback ?? 0.36, 0, 0.85);
  const dampFc = opts.dampFc ?? 3400;
  const lowCut = opts.lowCut ?? 240;
  const lineL = new Float32Array(delay);
  const lineR = new Float32Array(delay);
  const lpA = 1 - Math.exp((-TAU * dampFc) / sr);
  let lpL = 0;
  let lpR = 0;
  const hp = new OnePoleHP();
  const left = mix.left;
  const right = mix.right;
  const n = mix.totalSamples;
  let pos = 0;
  for (let i = 0; i < n; i += 1) {
    const dryL = left[i];
    const dryR = right[i];
    const dL = lineL[pos];
    const dR = lineR[pos];
    lpL += lpA * (dL - lpL);
    lpR += lpA * (dR - lpR);
    const monoIn = hp.process((dryL + dryR) * 0.5, lowCut, sr);
    // 左声道收到输入与右延迟反馈，右声道取左延迟输出 → 回声在左右间来回弹跳
    lineL[pos] = monoIn + lpR * feedback;
    lineR[pos] = lpL;
    left[i] = dryL + dL * wet;
    right[i] = dryR + dR * wet;
    pos += 1;
    if (pos >= delay) pos = 0;
  }
}

export interface ReverbGate {
  /** 每次开门的时间点（循环内秒数），通常为军鼓击打时刻 */
  windows: number[];
  /** 门保持打开的时长（秒） */
  gateSec: number;
  /** 关门淡出时长（秒），默认 0.012 */
  release?: number;
}

export interface ReverbOptions {
  /** 湿声增益（相对干声），默认 0.18 */
  wet?: number;
  /** 梳状反馈（衰减长度），0.6..0.93，默认 0.84 */
  decay?: number;
  /** 房间尺寸倍率 0.5..1.4，默认 1 */
  size?: number;
  /** 高频阻尼 0..1（越大混响越暗），默认 0.34 */
  damp?: number;
  /** 送入混响前的高通（Hz），默认 190 */
  lowCut?: number;
  /** 送入混响前的低通（Hz），默认 6200 */
  highCut?: number;
  /** 预延时（毫秒），默认 18 */
  preDelayMs?: number;
  /** 可选门限混响 */
  gate?: ReverbGate;
  /** 立体声交叉混合 0..1，默认 0.3 */
  cross?: number;
}

const COMB_LENGTHS = [1116, 1188, 1277, 1356, 1422, 1491];
const ALLPASS_LENGTHS = [556, 441, 341];
const STEREO_SPREAD = 23;

/** Freeverb 风格立体声混响：只跑中间周期稳态段，原地叠加湿声 */
export function applyReverb(mix: StereoMix, opts: ReverbOptions = {}): void {
  const sr = mix.sr;
  const loop = mix.loopSamples;
  const wet = opts.wet ?? 0.18;
  const decay = clampNum(opts.decay ?? 0.84, 0.3, 0.94);
  const size = clampNum(opts.size ?? 1, 0.4, 1.6);
  const damp = clampNum(opts.damp ?? 0.34, 0, 0.95);
  const lowCut = opts.lowCut ?? 190;
  const highCut = opts.highCut ?? 6200;
  const preDelay = Math.max(0, Math.round(((opts.preDelayMs ?? 18) / 1000) * sr));
  const crossMix = clampNum(opts.cross ?? 0.3, 0, 1);
  const lengthScale = (sr / 44100) * size;

  const preL = Math.max(1, Math.round(preDelay));
  const preBufL = new Float32Array(preL);
  const preBufR = new Float32Array(preL);
  let prePos = 0;

  const makeCombs = (spread: number): Array<{ buf: Float32Array; idx: number; store: number }> =>
    COMB_LENGTHS.map((len) => {
      const sizeLen = Math.max(2, Math.round((len + spread) * lengthScale));
      return { buf: new Float32Array(sizeLen), idx: 0, store: 0 };
    });
  const makeAllpass = (spread: number): Array<{ buf: Float32Array; idx: number }> =>
    ALLPASS_LENGTHS.map((len) => {
      const sizeLen = Math.max(2, Math.round((len + spread) * lengthScale));
      return { buf: new Float32Array(sizeLen), idx: 0 };
    });

  const combL = makeCombs(0);
  const combR = makeCombs(STEREO_SPREAD);
  const apL = makeAllpass(0);
  const apR = makeAllpass(STEREO_SPREAD);

  // 门限表（循环周期），非门限模式全为 1
  let gateTable: Float32Array | null = null;
  if (opts.gate) {
    gateTable = new Float32Array(loop);
    const gateSamples = Math.max(1, Math.round(opts.gate.gateSec * sr));
    const relSamples = Math.max(1, Math.round((opts.gate.release ?? 0.012) * sr));
    for (const win of opts.gate.windows) {
      const start = Math.round(win * sr);
      for (let s = 0; s < gateSamples; s += 1) {
        const k = s / gateSamples;
        const fade = s > gateSamples - relSamples ? (gateSamples - s) / relSamples : 1;
        const idx = (((start + s) % loop) + loop) % loop;
        gateTable[idx] = Math.max(gateTable[idx], fade * (0.75 + 0.25 * (1 - k)));
      }
    }
  }

  const feedback = decay;
  const damp1 = damp * 0.4;
  const damp2 = 1 - damp1;
  const wetScale = wet * 0.36;

  // 只渲染中间周期与其前面的混响尾段预滚：IR 在 ~3s 内衰减到 -80dB 以下
  const maxDecaySec = Math.min(loop / sr, Math.max(1.5, (-Math.log(1e-4) * 0.031) / Math.max(0.05, -Math.log(Math.max(0.3, decay)))));
  const preRoll = Math.min(loop, Math.round((maxDecaySec + 0.8) * sr));
  const startI = loop - preRoll;
  const endI = loop * 2;

  const hpL = new OnePoleHP();
  const hpR = new OnePoleHP();
  const lpL = new OnePoleLP(highCut, sr);
  const lpR = new OnePoleLP(highCut, sr);

  let hpL2 = 0;
  let hpR2 = 0;

  for (let i = startI; i < endI; i += 1) {
    // 干声（周期延拓输入：三周期内每周期相同）
    let inL = mix.left[i];
    let inR = mix.right[i];
    hpL2 = hpL.process(inL, lowCut, sr);
    hpR2 = hpR.process(inR, lowCut, sr);
    inL = lpL.process(hpL2);
    inR = lpR.process(hpR2);
    // 预延时
    const pdL = preBufL[prePos];
    const pdR = preBufR[prePos];
    preBufL[prePos] = inL;
    preBufR[prePos] = inR;
    prePos += 1;
    if (prePos >= preL) prePos = 0;
    const x = (pdL + pdR) * 0.5;
    const feedL = x * (1 - crossMix) + pdL * crossMix;
    const feedR = x * (1 - crossMix) + pdR * crossMix;

    let outL = 0;
    let outR = 0;
    for (let k = 0; k < combL.length; k += 1) {
      const c = combL[k];
      const y = c.buf[c.idx];
      c.store = y * damp2 + c.store * damp1;
      c.buf[c.idx] = feedL + c.store * feedback;
      c.idx += 1;
      if (c.idx >= c.buf.length) c.idx = 0;
      outL += y;
    }
    for (let k = 0; k < combR.length; k += 1) {
      const c = combR[k];
      const y = c.buf[c.idx];
      c.store = y * damp2 + c.store * damp1;
      c.buf[c.idx] = feedR + c.store * feedback;
      c.idx += 1;
      if (c.idx >= c.buf.length) c.idx = 0;
      outR += y;
    }
    for (let k = 0; k < apL.length; k += 1) {
      const a = apL[k];
      const bufOut = a.buf[a.idx];
      const out = -outL + bufOut;
      a.buf[a.idx] = outL + bufOut * 0.5;
      a.idx += 1;
      if (a.idx >= a.buf.length) a.idx = 0;
      outL = out;
    }
    for (let k = 0; k < apR.length; k += 1) {
      const a = apR[k];
      const bufOut = a.buf[a.idx];
      const out = -outR + bufOut;
      a.buf[a.idx] = outR + bufOut * 0.5;
      a.idx += 1;
      if (a.idx >= a.buf.length) a.idx = 0;
      outR = out;
    }

    if (i >= loop) {
      const g = gateTable === null ? 1 : gateTable[i % loop];
      mix.left[i] += outL * wetScale * g;
      mix.right[i] += outR * wetScale * g;
    }
  }
}

export interface SidechainOptions {
  /** 触发时间（循环内秒数），通常为底鼓时刻 */
  times: number[];
  /** 泵感深度 0..0.85：增益最低降到 1 - depth */
  depth: number;
  /** 底鼓击打后先放行瞬态的延迟（秒），默认 0.016 */
  delay?: number;
  /** 下压建立时间（秒），默认 0.032 */
  attack?: number;
  /** 恢复时间常数（秒），默认 0.16 */
  release?: number;
}

/** 根据底鼓时刻生成一个循环长度的侧链增益表（保留底鼓瞬态，随后压低再恢复） */
export function buildPumpTable(loopSamples: number, sr: number, opts: SidechainOptions): Float32Array {
  const table = new Float32Array(loopSamples);
  table.fill(1);
  const depth = clampNum(opts.depth, 0, 0.85);
  const delay = Math.max(0, opts.delay ?? 0.016);
  const attack = Math.max(0.001, opts.attack ?? 0.032);
  const release = Math.max(0.01, opts.release ?? 0.16);
  const total = delay + attack + release * 5;
  const totalSamples = Math.ceil(total * sr);
  for (const t of opts.times) {
    const start = Math.round(((((t % (loopSamples / sr)) + loopSamples / sr) % (loopSamples / sr)) * sr));
    for (let s = 0; s <= totalSamples; s += 1) {
      const tt = s / sr;
      let shape: number;
      if (tt < delay) shape = 0;
      else if (tt < delay + attack) {
        const u = (tt - delay) / attack;
        shape = Math.sin(u * Math.PI * 0.5);
      } else shape = Math.exp(-(tt - delay - attack) / release);
      const idx = (start + s) % loopSamples;
      const g = 1 - depth * shape;
      if (g < table[idx]) table[idx] = g;
    }
  }
  return table;
}

export interface FinalizeOptions {
  /** 最终峰值（0..0.98），默认 0.93 */
  targetPeak?: number;
  /** tanh 软削波驱动（0 关闭），2~4 明显增强响度与密度 */
  drive?: number;
  /** 母带级联高通截止（Hz），默认 26 */
  highpass?: number;
  /** 循环侧链泵感 */
  sidechain?: SidechainOptions;
}

/** 烘焙成单周期无缝立体声音频（提取三周期中间周期） */
export function finalizeLoop(
  mix: StereoMix,
  opts: FinalizeOptions = {},
): { left: Float32Array; right: Float32Array; sampleRate: number; duration: number } {
  const sr = mix.sr;
  const loop = mix.loopSamples;
  const targetPeak = clampNum(opts.targetPeak ?? 0.93, 0.05, 0.98);
  const drive = opts.drive ?? 2.2;
  const hpFc = opts.highpass ?? 26;

  // 1) 在完整三周期上做两级一阶高通（中间周期天然处于稳态，不破坏循环性）
  const hpL1 = new OnePoleHP();
  const hpL2 = new OnePoleHP();
  const hpR1 = new OnePoleHP();
  const hpR2 = new OnePoleHP();
  for (let i = 0; i < mix.totalSamples; i += 1) {
    mix.left[i] = hpL2.process(hpL1.process(mix.left[i], hpFc, sr), hpFc, sr);
    mix.right[i] = hpR2.process(hpR1.process(mix.right[i], hpFc, sr), hpFc, sr);
  }

  // 2) 截取中间周期
  const left = new Float32Array(loop);
  const right = new Float32Array(loop);
  for (let i = 0; i < loop; i += 1) {
    left[i] = mix.left[loop + i];
    right[i] = mix.right[loop + i];
  }

  // 3) 循环侧链泵感（周期表逐采样相乘，接缝保持连续）
  if (opts.sidechain && opts.sidechain.depth > 0) {
    const table = buildPumpTable(loop, sr, opts.sidechain);
    for (let i = 0; i < loop; i += 1) {
      const g = table[i];
      left[i] *= g;
      right[i] *= g;
    }
  }

  // 4) 归一化 → tanh 软削波 → 归一化到目标峰值
  let peak = 0;
  for (let i = 0; i < loop; i += 1) {
    const al = Math.abs(left[i]);
    const ar = Math.abs(right[i]);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  if (!(peak > 1e-9)) {
    return { left, right, sampleRate: sr, duration: loop / sr };
  }
  const pre = 1 / peak;
  if (drive > 0) {
    const norm = Math.tanh(drive);
    for (let i = 0; i < loop; i += 1) {
      left[i] = Math.tanh(left[i] * pre * drive) / norm;
      right[i] = Math.tanh(right[i] * pre * drive) / norm;
    }
  } else {
    for (let i = 0; i < loop; i += 1) {
      left[i] *= pre;
      right[i] *= pre;
    }
  }
  let peak2 = 0;
  for (let i = 0; i < loop; i += 1) {
    const al = Math.abs(left[i]);
    const ar = Math.abs(right[i]);
    if (al > peak2) peak2 = al;
    if (ar > peak2) peak2 = ar;
  }
  const post = targetPeak / Math.max(1e-9, peak2);
  for (let i = 0; i < loop; i += 1) {
    left[i] *= post;
    right[i] *= post;
  }
  return { left, right, sampleRate: sr, duration: loop / sr };
}

/** 兼容导出：等功率声像函数（供外部自定义乐器使用） */
export { panGains };

/* ───────── 段落级轻微音高调制（变调） ───────── */

export interface PitchModSection {
  /** 段落起始（秒） */
  startSec: number;
  /** 段落结束（秒） */
  endSec: number;
}

export interface PitchModOptions {
  /** 最大音高偏移（音分），默认 10 */
  depthCents?: number;
  /** 调制基准速率（Hz），每段按长度取整为整数个周期，默认 0.42 */
  rateHz?: number;
}

/** 循环缓冲上的 4 点三次插值读取（p 以采样为单位，自动回绕） */
function cubicSampleLoop(buf: Float32Array, p: number): number {
  const n = buf.length;
  const i1 = Math.floor(p);
  const t = p - i1;
  const i0 = (i1 - 1 + n) % n;
  const i2 = (i1 + 1) % n;
  const i3 = (i1 + 2) % n;
  const y0 = buf[i0];
  const y1 = buf[i1 % n];
  const y2 = buf[i2];
  const y3 = buf[i3];
  const a = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
  const b = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
  const c = -0.5 * y0 + 0.5 * y2;
  return ((a * t + b) * t + c) * t + y1;
}

/**
 * 按段落施加轻微音高调制：每个段落内部按正弦缓慢漂移 ±depthCents 音分（不改变调性），
 * 每段取整数个调制周期并归一化读位置，使段落边界与循环接缝逐采样连续、时长不变。
 * 通过变速读取（重采样）实现，因此音高变化时节奏会有极微小起伏（±10 音分约 0.6%）。
 */
export function applySectionPitchModulation(
  audio: { left: Float32Array; right: Float32Array; sampleRate: number; duration: number },
  sections: PitchModSection[],
  opts: PitchModOptions = {},
): { left: Float32Array; right: Float32Array; sampleRate: number; duration: number } {
  const sr = audio.sampleRate;
  const n = audio.left.length;
  if (n === 0 || sections.length === 0) return audio;
  const depth = opts.depthCents ?? 10;
  const rateHz = opts.rateHz ?? 0.42;

  // 每个采样点的瞬时读取速率倍率（默认 1）
  const rates = new Float32Array(n);
  rates.fill(1);
  for (const sec of sections) {
    const i0 = Math.max(0, Math.min(n, Math.round(sec.startSec * sr)));
    const i1 = Math.max(0, Math.min(n, Math.round(sec.endSec * sr)));
    const len = i1 - i0;
    if (len < 16) continue;
    const cycles = Math.max(1, Math.round((len / sr) * rateHz));
    let sum = 0;
    for (let i = 0; i < len; i += 1) {
      const cents = depth * Math.sin((TAU * cycles * i) / len);
      const r = Math.pow(2, cents / 1200);
      rates[i0 + i] = r;
      sum += r;
    }
    // 归一化使段落内累计读位置恰好等于段落长度，保证段落边界与循环接缝连续
    const scale = len / Math.max(1e-9, sum);
    for (let i = i0; i < i1; i += 1) rates[i] *= scale;
  }

  // 累计读取位置（采样，小数）
  const pos = new Float64Array(n);
  let cursor = 0;
  for (let i = 0; i < n; i += 1) {
    pos[i] = cursor;
    cursor += rates[i];
  }

  // 记录调制前峰值，调制后恢复相同峰值（避免三次插值过冲改变响度指标）
  let peakBefore = 0;
  for (let i = 0; i < n; i += 1) {
    const al = Math.abs(audio.left[i]);
    const ar = Math.abs(audio.right[i]);
    if (al > peakBefore) peakBefore = al;
    if (ar > peakBefore) peakBefore = ar;
  }

  const left = new Float32Array(n);
  const right = new Float32Array(n);
  let peakAfter = 0;
  for (let i = 0; i < n; i += 1) {
    const p = pos[i];
    const l = cubicSampleLoop(audio.left, p);
    const r = cubicSampleLoop(audio.right, p);
    left[i] = l;
    right[i] = r;
    const al = Math.abs(l);
    const ar = Math.abs(r);
    if (al > peakAfter) peakAfter = al;
    if (ar > peakAfter) peakAfter = ar;
  }
  if (peakBefore > 1e-9 && peakAfter > 1e-9) {
    const scale = peakBefore / peakAfter;
    if (Math.abs(scale - 1) > 1e-6) {
      for (let i = 0; i < n; i += 1) {
        left[i] *= scale;
        right[i] *= scale;
      }
    }
  }
  return { left, right, sampleRate: sr, duration: audio.duration };
}
