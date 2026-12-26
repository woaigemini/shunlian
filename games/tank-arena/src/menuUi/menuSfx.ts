/**
 * 独立主菜单界面音效（纯 TypeScript 离线合成内核，零 DOM 依赖）
 *
 * 21 个界面音效：悬停 / 点击 / 返回 / 开关开合 / 滑块刻度 / 卡片选择 /
 * 匹配开始·取消·找到对手 / 倒计时 / 就绪 / 部署 / 改键捕获·完成 / 恢复默认 /
 * 登录聚焦·键入·验证·成功·失败。
 * 音色与界面配乐同一套「精密沙盘」调性：低中频为主、机械质感、无明亮欢快的高音铃音。
 * 输出为立体声（左右声道相同），可直接用项目的 16-bit WAV 编码器烘焙。
 */

export const MENU_SFX_SAMPLE_RATE = 44100;

export type MenuSfxId =
  | 'hover'
  | 'click'
  | 'back'
  | 'toggle-on'
  | 'toggle-off'
  | 'tick'
  | 'select'
  | 'match-start'
  | 'match-cancel'
  | 'match-found'
  | 'countdown'
  | 'ready'
  | 'deploy'
  | 'key-capture'
  | 'key-bound'
  | 'reset'
  | 'login-focus'
  | 'login-type'
  | 'login-verify'
  | 'login-success'
  | 'login-fail';

export const MENU_SFX_IDS: readonly MenuSfxId[] = [
  'hover',
  'click',
  'back',
  'toggle-on',
  'toggle-off',
  'tick',
  'select',
  'match-start',
  'match-cancel',
  'match-found',
  'countdown',
  'ready',
  'deploy',
  'key-capture',
  'key-bound',
  'reset',
  'login-focus',
  'login-type',
  'login-verify',
  'login-success',
  'login-fail',
];

export interface MenuSfxMeta {
  id: MenuSfxId;
  name: string;
  usage: string;
  duration: number;
  targetPeak: number;
}

const SFX_DEFS: Readonly<Record<MenuSfxId, { name: string; usage: string; duration: number; targetPeak: number }>> = {
  hover: { name: '悬停轻触', usage: '鼠标移到导航 / 主按钮 / 卡片上', duration: 0.05, targetPeak: 0.16 },
  click: { name: '按钮点击', usage: '导航切换、主按钮、图标按钮', duration: 0.11, targetPeak: 0.55 },
  back: { name: '返回', usage: '取消匹配、返回配置、Esc 取消改键', duration: 0.2, targetPeak: 0.5 },
  'toggle-on': { name: '开启切换', usage: '开关打开、分段选中、取消静音', duration: 0.18, targetPeak: 0.5 },
  'toggle-off': { name: '关闭切换', usage: '开关关闭、静音', duration: 0.18, targetPeak: 0.5 },
  tick: { name: '滑块刻度', usage: '拖动音量滑块', duration: 0.04, targetPeak: 0.26 },
  select: { name: '卡片选择', usage: '坦克库选择底盘 / 武器 / 探测器；AI 难度与地图', duration: 0.28, targetPeak: 0.62 },
  'match-start': { name: '开始匹配', usage: '点击开始匹配（升调扫描）', duration: 0.82, targetPeak: 0.6 },
  'match-cancel': { name: '取消匹配', usage: '取消匹配 / 离开匹配页', duration: 0.44, targetPeak: 0.55 },
  'match-found': { name: '找到对手', usage: '匹配成功（低频重击 + 暗色和弦 + 钟琴）', duration: 1.65, targetPeak: 0.88 },
  countdown: { name: '倒计时滴答', usage: '找到对手后的每秒倒计时', duration: 0.14, targetPeak: 0.5 },
  ready: { name: '就绪确认', usage: '立即进入 / 倒计时结束自动就绪（D 小调和弦）', duration: 1.08, targetPeak: 0.72 },
  deploy: { name: '部署确认', usage: '开始人机对战（机械落锁 + 液压泄压 + 五度和弦）', duration: 1.05, targetPeak: 0.78 },
  'key-capture': { name: '改键捕获', usage: '点击按键进入改键状态', duration: 0.09, targetPeak: 0.4 },
  'key-bound': { name: '改键完成', usage: '成功绑定新按键', duration: 0.32, targetPeak: 0.55 },
  reset: { name: '恢复默认', usage: '恢复默认设置（下行扫频 + 落锤）', duration: 0.65, targetPeak: 0.6 },
  'login-focus': { name: '登录 · 输入框聚焦', usage: '账号 / 密码输入框获得焦点', duration: 0.14, targetPeak: 0.34 },
  'login-type': { name: '登录 · 键入字符', usage: '账号 / 密码输入框键入字符（轻触）', duration: 0.06, targetPeak: 0.22 },
  'login-verify': { name: '登录 · 验证连接', usage: '点击登录后校验账号 / 连接服务器（上扬数据扫描）', duration: 0.85, targetPeak: 0.58 },
  'login-success': { name: '登录 · 成功', usage: '登录成功：机械解锁 + D 小调和弦 + 低频落定', duration: 1.5, targetPeak: 0.8 },
  'login-fail': { name: '登录 · 失败', usage: '登录失败 / 校验不通过：低沉双短蜂鸣（小二度不协和）', duration: 0.58, targetPeak: 0.62 },
};

export const MENU_SFX_META: readonly MenuSfxMeta[] = MENU_SFX_IDS.map((id) => ({
  id,
  name: SFX_DEFS[id].name,
  usage: SFX_DEFS[id].usage,
  duration: SFX_DEFS[id].duration,
  targetPeak: SFX_DEFS[id].targetPeak,
}));

export interface RenderedMenuSfx {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
  id: MenuSfxId;
}

/* ───────────────────────── 基础合成工具 ───────────────────────── */

type Wave = 'sin' | 'tri' | 'saw' | 'pulse';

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

function waveAt(wave: Wave, phase: number): number {
  if (wave === 'tri') return 1 - 4 * Math.abs(phase - 0.5);
  if (wave === 'saw') return 2 * phase - 1;
  if (wave === 'pulse') return phase < 0.32 ? 1 : -1;
  return Math.sin(2 * Math.PI * phase);
}

/** 在输出缓冲上叠加一个单音（可选一阶低通） */
function addTone(
  out: Float32Array,
  sr: number,
  start: number,
  dur: number,
  freq: (t: number) => number,
  amp: (t: number) => number,
  wave: Wave = 'sin',
  lowpassHz = 0,
): void {
  const i0 = Math.floor(start * sr);
  const count = Math.floor(dur * sr);
  let phase = 0;
  let lp = 0;
  const a = lowpassHz > 0 ? 1 - Math.exp((-2 * Math.PI * lowpassHz) / sr) : 1;
  for (let s = 0; s < count; s += 1) {
    const idx = i0 + s;
    if (idx >= out.length) break;
    const tt = s / sr;
    phase += freq(tt) / sr;
    if (phase >= 1) phase -= Math.floor(phase);
    let v = waveAt(wave, phase);
    if (lowpassHz > 0) {
      lp += a * (v - lp);
      v = lp;
    }
    out[idx] += v * amp(tt);
  }
}

/** 在输出缓冲上叠加一段确定性噪声（低通 / 高通 / 带通，截止频率可随时间变化） */
function addNoise(
  out: Float32Array,
  sr: number,
  start: number,
  dur: number,
  amp: (t: number) => number,
  seed: number,
  mode: 'lp' | 'hp' | 'bp',
  cutoff: (t: number) => number,
): void {
  const i0 = Math.floor(start * sr);
  const count = Math.floor(dur * sr);
  const rnd = mulberry32(seed);
  let lp = 0;
  let lp2 = 0;
  let a = 1 - Math.exp((-2 * Math.PI * Math.max(40, cutoff(0))) / sr);
  for (let s = 0; s < count; s += 1) {
    const idx = i0 + s;
    if (idx >= out.length) break;
    const tt = s / sr;
    if ((s & 31) === 0) a = 1 - Math.exp((-2 * Math.PI * Math.max(40, cutoff(tt))) / sr);
    const n = rnd() * 2 - 1;
    let v: number;
    if (mode === 'lp') {
      lp += a * (n - lp);
      v = lp;
    } else if (mode === 'hp') {
      lp += a * (n - lp);
      v = n - lp;
    } else {
      lp += a * (n - lp);
      lp2 += a * 0.5 * (lp - lp2);
      v = lp - lp2;
    }
    out[idx] += v * amp(tt);
  }
}

/** 快起音指数衰减包络 */
function decayEnv(t: number, attack: number, decay: number): number {
  return (1 - Math.exp(-t / attack)) * Math.exp(-t / decay);
}

/* ───────────────────────── 各音效波形 ───────────────────────── */

function buildRawSfx(id: MenuSfxId, sr: number): Float32Array {
  const dur = SFX_DEFS[id].duration;
  const n = Math.ceil(dur * sr);
  const out = new Float32Array(n);

  switch (id) {
    case 'hover': {
      addTone(out, sr, 0, 0.045, () => 1760, (t) => 0.6 * decayEnv(t, 0.001, 0.011), 'sin');
      addNoise(out, sr, 0, 0.03, (t) => 0.22 * Math.exp(-t / 0.007), 101, 'hp', () => 2200);
      break;
    }
    case 'click': {
      addTone(out, sr, 0, 0.1, (t) => 232 - 64 * Math.min(1, t / 0.03), (t) => 0.9 * decayEnv(t, 0.001, 0.024), 'sin');
      addNoise(out, sr, 0, 0.05, (t) => 0.5 * Math.exp(-t / 0.008), 103, 'hp', () => 1700);
      addTone(out, sr, 0.004, 0.08, () => 1160, (t) => 0.32 * Math.exp(-t / 0.015), 'sin');
      break;
    }
    case 'back': {
      addTone(out, sr, 0, 0.08, () => 392, (t) => 0.8 * decayEnv(t, 0.004, 0.05), 'tri', 1500);
      addTone(out, sr, 0.075, 0.12, () => 294, (t) => 0.8 * decayEnv(t, 0.004, 0.06), 'tri', 1400);
      break;
    }
    case 'toggle-on': {
      addTone(out, sr, 0, 0.075, () => 330, (t) => 0.72 * decayEnv(t, 0.003, 0.05), 'tri', 1500);
      addTone(out, sr, 0.06, 0.12, () => 494, (t) => 0.8 * decayEnv(t, 0.003, 0.065), 'tri', 1500);
      break;
    }
    case 'toggle-off': {
      addTone(out, sr, 0, 0.075, () => 494, (t) => 0.72 * decayEnv(t, 0.003, 0.05), 'tri', 1500);
      addTone(out, sr, 0.06, 0.12, () => 330, (t) => 0.8 * decayEnv(t, 0.003, 0.065), 'tri', 1400);
      break;
    }
    case 'tick': {
      addTone(out, sr, 0, 0.034, () => 1480, (t) => 0.8 * decayEnv(t, 0.0008, 0.007), 'sin');
      addNoise(out, sr, 0, 0.02, (t) => 0.28 * Math.exp(-t / 0.005), 107, 'hp', () => 2400);
      break;
    }
    case 'select': {
      addTone(out, sr, 0, 0.26, (t) => 62 + 150 * Math.exp(-t / 0.055), (t) => 0.95 * decayEnv(t, 0.0015, 0.075), 'sin');
      addTone(out, sr, 0.015, 0.22, () => 660, (t) => 0.4 * Math.exp(-t / 0.06), 'sin', 1600);
      addNoise(out, sr, 0, 0.055, (t) => 0.38 * Math.exp(-t / 0.011), 109, 'bp', () => 1250);
      break;
    }
    case 'match-start': {
      // 升调扫描 + 渐强噪声：像搜索雷达充能
      addTone(
        out,
        sr,
        0,
        0.8,
        (t) => 170 + 270 * Math.pow(Math.min(1, t / 0.78), 1.6),
        (t) => 0.7 * Math.sin(Math.min(1, t / 0.05) * Math.PI * 0.5) * (0.35 + 0.65 * Math.min(1, t / 0.78)) * Math.exp(-Math.max(0, t - 0.62) / 0.05),
        'tri',
        1600,
      );
      addNoise(
        out,
        sr,
        0,
        0.8,
        (t) => 0.32 * Math.sin(Math.min(1, t / 0.05) * Math.PI * 0.5) * (0.2 + 0.8 * Math.min(1, t / 0.78)) * Math.exp(-Math.max(0, t - 0.62) / 0.06),
        113,
        'lp',
        (t) => 300 + 1400 * Math.min(1, t / 0.78),
      );
      addTone(out, sr, 0, 0.12, () => 118, (t) => 0.5 * decayEnv(t, 0.002, 0.03), 'sin');
      break;
    }
    case 'match-cancel': {
      addTone(
        out,
        sr,
        0,
        0.42,
        (t) => 430 - 280 * Math.pow(Math.min(1, t / 0.4), 0.8),
        (t) => 0.72 * (1 - Math.exp(-t / 0.006)) * Math.exp(-t / 0.18),
        'tri',
        1300,
      );
      addNoise(out, sr, 0, 0.4, (t) => 0.28 * (1 - Math.exp(-t / 0.01)) * Math.exp(-t / 0.14), 127, 'lp', (t) => 1500 - 900 * Math.min(1, t / 0.4));
      break;
    }
    case 'match-found': {
      // 低频重击
      addTone(out, sr, 0, 1.3, (t) => 38 + 75 * Math.exp(-t / 0.045), (t) => 0.98 * decayEnv(t, 0.002, 0.42), 'sin');
      addNoise(out, sr, 0, 0.25, (t) => 0.55 * Math.exp(-t / 0.055), 131, 'lp', () => 220);
      // 暗色和弦（A2 + E3 + A3 + C4，A 小调）
      addTone(out, sr, 0.02, 1.55, () => 110, (t) => 0.34 * decayEnv(t, 0.03, 1.0), 'saw', 760);
      addTone(out, sr, 0.02, 1.55, () => 164.81, (t) => 0.27 * decayEnv(t, 0.03, 0.95), 'saw', 760);
      addTone(out, sr, 0.02, 1.5, () => 220, (t) => 0.22 * decayEnv(t, 0.035, 0.85), 'saw', 800);
      addTone(out, sr, 0.03, 1.4, () => 261.63, (t) => 0.16 * decayEnv(t, 0.04, 0.75), 'saw', 820);
      // 钟琴确认音 + 高频空气渐入
      addTone(out, sr, 0.06, 1.4, () => 440, (t) => 0.3 * decayEnv(t, 0.004, 0.5), 'sin');
      addTone(out, sr, 0.06, 1.2, () => 880, (t) => 0.1 * decayEnv(t, 0.004, 0.32), 'sin');
      addNoise(out, sr, 0, 0.55, (t) => 0.22 * Math.min(1, t / 0.5) * Math.exp(-Math.max(0, t - 0.48) / 0.035), 137, 'lp', (t) => 260 + 900 * Math.min(1, t / 0.5));
      break;
    }
    case 'countdown': {
      addTone(out, sr, 0, 0.13, () => 520, (t) => 0.8 * decayEnv(t, 0.0015, 0.036), 'sin', 1700);
      addTone(out, sr, 0, 0.13, () => 260, (t) => 0.5 * Math.exp(-t / 0.04), 'sin');
      addNoise(out, sr, 0, 0.03, (t) => 0.24 * Math.exp(-t / 0.006), 139, 'hp', () => 1800);
      break;
    }
    case 'ready': {
      // D 小调确认和弦（D3 + A3 + D4 + F4）+ 轻钟琴
      addTone(out, sr, 0, 1.05, () => 146.83, (t) => 0.6 * decayEnv(t, 0.012, 0.45), 'saw', 780);
      addTone(out, sr, 0, 1.05, () => 220, (t) => 0.42 * decayEnv(t, 0.014, 0.42), 'saw', 780);
      addTone(out, sr, 0, 1.0, () => 293.66, (t) => 0.34 * decayEnv(t, 0.016, 0.38), 'saw', 800);
      addTone(out, sr, 0.01, 0.95, () => 349.23, (t) => 0.22 * decayEnv(t, 0.018, 0.34), 'saw', 820);
      addTone(out, sr, 0.05, 0.85, () => 440, (t) => 0.26 * decayEnv(t, 0.004, 0.35), 'sin');
      addNoise(out, sr, 0, 0.36, (t) => 0.2 * decayEnv(t, 0.02, 0.18), 149, 'lp', (t) => 500 + 800 * Math.min(1, t / 0.35));
      break;
    }
    case 'deploy': {
      // 机械落锁：重物落地 + 锁扣 + 液压泄压 + 五度确认
      addTone(out, sr, 0, 0.55, (t) => 48 + 90 * Math.exp(-t / 0.035), (t) => 0.95 * decayEnv(t, 0.002, 0.16), 'sin');
      addNoise(out, sr, 0.01, 0.07, (t) => 0.55 * Math.exp(-t / 0.013), 151, 'bp', () => 1400);
      addTone(out, sr, 0.01, 0.14, () => 880, (t) => 0.34 * decayEnv(t, 0.001, 0.03), 'sin', 2000);
      addNoise(out, sr, 0.05, 0.78, (t) => 0.28 * decayEnv(t, 0.02, 0.22), 157, 'lp', (t) => 1800 - 900 * Math.min(1, t / 0.75));
      addTone(out, sr, 0.12, 0.85, () => 164.81, (t) => 0.4 * decayEnv(t, 0.02, 0.4), 'saw', 700);
      addTone(out, sr, 0.12, 0.85, () => 246.94, (t) => 0.3 * decayEnv(t, 0.02, 0.38), 'saw', 700);
      break;
    }
    case 'key-capture': {
      addTone(out, sr, 0, 0.08, () => 820, (t) => 0.7 * decayEnv(t, 0.001, 0.02), 'sin', 1800);
      addNoise(out, sr, 0, 0.03, (t) => 0.3 * Math.exp(-t / 0.007), 163, 'hp', () => 2000);
      break;
    }
    case 'key-bound': {
      addTone(out, sr, 0, 0.085, () => 330, (t) => 0.62 * decayEnv(t, 0.003, 0.045), 'tri', 1500);
      addTone(out, sr, 0.08, 0.22, () => 440, (t) => 0.68 * decayEnv(t, 0.003, 0.07), 'tri', 1500);
      addTone(out, sr, 0.085, 0.2, () => 660, (t) => 0.2 * decayEnv(t, 0.003, 0.06), 'sin');
      break;
    }
    case 'reset': {
      addTone(
        out,
        sr,
        0,
        0.56,
        (t) => 520 * Math.pow(130 / 520, Math.min(1, t / 0.5)),
        (t) => 0.65 * (1 - Math.exp(-t / 0.01)) * Math.exp(-t / 0.28),
        'tri',
        1300,
      );
      addNoise(out, sr, 0, 0.55, (t) => 0.26 * (1 - Math.exp(-t / 0.02)) * Math.exp(-t / 0.25), 167, 'lp', (t) => 1400 - 900 * Math.min(1, t / 0.5));
      addTone(out, sr, 0.42, 0.22, (t) => 60 + 50 * Math.exp(-t / 0.03), (t) => 0.62 * decayEnv(t, 0.002, 0.06), 'sin');
      break;
    }
    case 'login-focus': {
      // 输入框聚焦：轻点 + 短促带通气声
      addTone(out, sr, 0, 0.1, () => 392, (t) => 0.7 * decayEnv(t, 0.002, 0.035), 'tri', 1600);
      addTone(out, sr, 0.02, 0.09, () => 784, (t) => 0.22 * decayEnv(t, 0.002, 0.03), 'sin');
      addNoise(out, sr, 0, 0.07, (t) => 0.26 * Math.exp(-t / 0.016), 173, 'bp', () => 1100);
      break;
    }
    case 'login-type': {
      // 键入字符：键帽轻触
      addTone(out, sr, 0, 0.04, () => 1180, (t) => 0.75 * decayEnv(t, 0.0008, 0.009), 'sin');
      addNoise(out, sr, 0, 0.03, (t) => 0.34 * Math.exp(-t / 0.006), 179, 'bp', () => 1500);
      addTone(out, sr, 0, 0.035, () => 196, (t) => 0.3 * decayEnv(t, 0.001, 0.01), 'sin');
      break;
    }
    case 'login-verify': {
      // 登录验证 / 连接：上扬数据扫描 + 脉冲尾音（与匹配开始同一族但更克制）
      addTone(
        out,
        sr,
        0,
        0.8,
        (t) => 150 + 250 * Math.pow(Math.min(1, t / 0.72), 1.5),
        (t) =>
          0.66 *
          Math.sin(Math.min(1, t / 0.05) * Math.PI * 0.5) *
          (0.35 + 0.65 * Math.min(1, t / 0.72)) *
          Math.exp(-Math.max(0, t - 0.6) / 0.06),
        'tri',
        1500,
      );
      addNoise(
        out,
        sr,
        0,
        0.78,
        (t) => 0.3 * Math.sin(Math.min(1, t / 0.06) * Math.PI * 0.5) * (0.2 + 0.8 * Math.min(1, t / 0.72)) * Math.exp(-Math.max(0, t - 0.62) / 0.07),
        181,
        'bp',
        (t) => 420 + 1500 * Math.min(1, t / 0.72),
      );
      addTone(out, sr, 0, 0.11, () => 110, (t) => 0.46 * decayEnv(t, 0.002, 0.03), 'sin');
      break;
    }
    case 'login-success': {
      // 登录成功：机械解锁 + D 小调和弦 + 低频落定（保持暗色克制，不做明亮欢快的铃音）
      addTone(out, sr, 0, 0.5, (t) => 44 + 80 * Math.exp(-t / 0.04), (t) => 0.92 * decayEnv(t, 0.002, 0.16), 'sin');
      addNoise(out, sr, 0.01, 0.08, (t) => 0.5 * Math.exp(-t / 0.014), 191, 'bp', () => 1300);
      addTone(out, sr, 0.02, 0.3, () => 293.66, (t) => 0.3 * decayEnv(t, 0.003, 0.07), 'tri', 1500);
      addTone(out, sr, 0.16, 1.25, () => 146.83, (t) => 0.56 * decayEnv(t, 0.02, 0.5), 'saw', 760);
      addTone(out, sr, 0.16, 1.25, () => 220, (t) => 0.42 * decayEnv(t, 0.022, 0.46), 'saw', 760);
      addTone(out, sr, 0.16, 1.2, () => 293.66, (t) => 0.34 * decayEnv(t, 0.024, 0.42), 'saw', 800);
      addTone(out, sr, 0.18, 1.1, () => 349.23, (t) => 0.22 * decayEnv(t, 0.026, 0.38), 'saw', 820);
      addTone(out, sr, 0.2, 0.95, () => 440, (t) => 0.24 * decayEnv(t, 0.004, 0.34), 'sin');
      addNoise(
        out,
        sr,
        0.12,
        0.5,
        (t) => 0.2 * Math.min(1, t / 0.4) * Math.exp(-Math.max(0, t - 0.42) / 0.04),
        193,
        'lp',
        (t) => 300 + 800 * Math.min(1, t / 0.5),
      );
      break;
    }
    case 'login-fail': {
      // 登录失败：低沉双短蜂鸣（小二度不协和）+ 拒绝噪点
      addTone(out, sr, 0, 0.2, () => 138.59, (t) => 0.72 * (1 - Math.exp(-t / 0.004)) * Math.exp(-t / 0.085), 'saw', 900);
      addTone(out, sr, 0, 0.2, () => 146.83, (t) => 0.66 * (1 - Math.exp(-t / 0.004)) * Math.exp(-t / 0.085), 'saw', 900);
      addTone(out, sr, 0.24, 0.24, () => 138.59, (t) => 0.6 * (1 - Math.exp(-t / 0.004)) * Math.exp(-t / 0.09), 'saw', 900);
      addTone(out, sr, 0.24, 0.24, () => 146.83, (t) => 0.56 * (1 - Math.exp(-t / 0.004)) * Math.exp(-t / 0.09), 'saw', 900);
      addNoise(out, sr, 0, 0.16, (t) => 0.26 * Math.exp(-t / 0.03), 197, 'lp', () => 420);
      addTone(out, sr, 0, 0.12, () => 62, (t) => 0.5 * decayEnv(t, 0.002, 0.035), 'sin');
      break;
    }
  }
  return out;
}

/** 离线渲染单个界面音效（立体声 L=R，Float32） */
export function renderMenuSfx(id: MenuSfxId, sampleRate: number = MENU_SFX_SAMPLE_RATE): RenderedMenuSfx {
  const def = SFX_DEFS[id];
  const raw = buildRawSfx(id, sampleRate);
  const n = raw.length;
  // 首尾极短淡入淡出，避免播放时出现爆音
  const fadeIn = Math.min(n, Math.floor(0.002 * sampleRate));
  const fadeOut = Math.min(n, Math.floor(0.012 * sampleRate));
  for (let i = 0; i < fadeIn; i += 1) raw[i] *= i / fadeIn;
  for (let i = 0; i < fadeOut; i += 1) raw[n - 1 - i] *= i / fadeOut;
  let peak = 0;
  for (let i = 0; i < n; i += 1) peak = Math.max(peak, Math.abs(raw[i]));
  const k = peak > 1e-9 ? def.targetPeak / peak : 1;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const v = raw[i] * k;
    left[i] = v;
    right[i] = v;
  }
  return { left, right, sampleRate, duration: n / sampleRate, id };
}
