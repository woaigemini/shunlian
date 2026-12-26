import './preview.css';
import { CHASSIS_MODELS, CHASSIS_ORDER, type ChassisId } from '../chassis/chassisModel';
import { paintChassis, paintTurretPlatform } from '../chassis/chassisTexture';
import { INFRARED_DETECTOR_SPEC, RADAR_DETECTOR_SPEC } from '../turret/detector';
import {
  DETECTOR_ART_ANCHOR,
  DETECTOR_ART_MASTER_SIZE,
  DETECTOR_ART_MODELS,
  DETECTOR_ART_PALETTE,
  DETECTOR_ART_TEXTURE_SCALE,
  DETECTOR_ART_TEXTURE_SIZE,
  detectorPlatformMount,
  paintDetector,
  paintDetectorOnPlatform,
  type DetectorArtKind,
} from './index';

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`缺少 #${id}`);
  return el as T;
}

const pairCanvas = $<HTMLCanvasElement>('stage-pair');
const chassisCanvas = $<HTMLCanvasElement>('stage-chassis');
const layerIr = $<HTMLCanvasElement>('layer-ir');
const layerRadar = $<HTMLCanvasElement>('layer-radar');
const angleInput = $<HTMLInputElement>('ctrl-angle');
const angleOut = $<HTMLOutputElement>('out-angle');
const guidesCheck = $<HTMLInputElement>('ctrl-guides');
const autoCheck = $<HTMLInputElement>('ctrl-auto');
const glowCheck = $<HTMLInputElement>('ctrl-glow');
const pairTelemetry = $<HTMLParagraphElement>('pair-telemetry');
const chassisTelemetry = $<HTMLParagraphElement>('chassis-telemetry');

const state = {
  angleDeg: 0,
  guides: true,
  auto: false,
  glow: true,
};

function drawBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, step: number): void {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0B1628';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.075)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
}

function label(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color = '#94A3B8', font = '12px Consolas, monospace'): void {
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, x, y);
}

function drawPair(ctx: CanvasRenderingContext2D, time: number): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  drawBackdrop(ctx, w, h, 28);
  const glow = state.glow ? 0.85 + 0.15 * Math.sin(time * 3.2) : 0;
  const scale = 5.4;
  const items: Array<{ kind: DetectorArtKind; cx: number; title: string; sub: string; accent: string }> = [
    {
      kind: 'infrared',
      cx: w * 0.27,
      title: '红外探测器 · INFRARED SCANNER',
      sub: '±30° 扇扫 · 80 格 · 精确位置 + 方位 · 不区分敌我',
      accent: DETECTOR_ART_PALETTE.irLens,
    },
    {
      kind: 'radar',
      cx: w * 0.73,
      title: '雷达探测器 · RADAR ARRAY',
      sub: '360° 圆波 · 60 格 · 量化圆点 · 带 IFF 敌我识别',
      accent: DETECTOR_ART_PALETTE.radarDish,
    },
  ];
  const cy = h * 0.52;

  for (const item of items) {
    const model = DETECTOR_ART_MODELS[item.kind];
    // 分隔线
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(item.kind === 'infrared' ? w * 0.5 : 0, 26);
    ctx.lineTo(item.kind === 'infrared' ? w * 0.5 : 0, h - 26);
    ctx.stroke();

    if (state.guides) {
      // 锚点十字 + 外接矩形 + 扫描范围示意
      const halfW = model.footprint.maxX * scale;
      const halfH = Math.abs(model.footprint.maxY) * scale;
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.strokeRect(item.cx - halfW, cy - halfH, halfW * 2, halfH * 2);
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(item.cx - 16, cy);
      ctx.lineTo(item.cx + 16, cy);
      ctx.moveTo(item.cx, cy - 16);
      ctx.lineTo(item.cx, cy + 16);
      ctx.strokeStyle = 'rgba(237, 243, 251, 0.55)';
      ctx.stroke();
      if (item.kind === 'infrared') {
        const half = (INFRARED_DETECTOR_SPEC.halfAngleDeg * Math.PI) / 180;
        const len = halfW + 46;
        ctx.strokeStyle = 'rgba(255, 122, 47, 0.6)';
        ctx.lineWidth = 1.2;
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(item.cx, cy);
          ctx.lineTo(item.cx + Math.cos(s * half) * len, cy + Math.sin(s * half) * len);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(item.cx, cy, halfW + 38, -half, half);
        ctx.strokeStyle = 'rgba(255, 122, 47, 0.28)';
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(item.cx, cy, halfW + 46, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(34, 211, 238, 0.42)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([6, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
        for (const k of [0.55, 0.8]) {
          ctx.beginPath();
          ctx.arc(item.cx, cy, (halfW + 46) * k, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(34, 211, 238, 0.18)';
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    paintDetector(ctx, item.kind, {
      centerX: item.cx,
      centerY: cy,
      scale,
      rotation: (state.angleDeg * Math.PI) / 180,
      glow,
      shadow: true,
    });

    // 顶部标题
    ctx.fillStyle = item.accent;
    ctx.fillRect(item.cx - 210, 24, 5, 30);
    label(ctx, item.cx - 194, 42, item.title, '#EDF3FB', 'bold 18px "Microsoft YaHei", "PingFang SC", sans-serif');
    label(ctx, item.cx - 194, 62, item.sub, '#8EA0BA', '12px "Microsoft YaHei", "PingFang SC", sans-serif');
    label(
      ctx,
      item.cx - 210,
      h - 22,
      `母版 ${DETECTOR_ART_MASTER_SIZE}×${DETECTOR_ART_MASTER_SIZE} · 锚点 (${DETECTOR_ART_ANCHOR[0]}, ${DETECTOR_ART_ANCHOR[1]}) · 外接 ${(model.footprint.maxX - model.footprint.minX).toFixed(1)}×${(model.footprint.maxY - model.footprint.minY).toFixed(1)} · 回转半径 ${model.sweptRadius.toFixed(1)}`,
      '#64748B',
    );
  }

  pairTelemetry.textContent =
    `贴图输出 ${DETECTOR_ART_TEXTURE_SIZE}×${DETECTOR_ART_TEXTURE_SIZE} @${DETECTOR_ART_TEXTURE_SCALE}× · ` +
    `红外 ${DETECTOR_ART_MODELS.infrared.accent} / 雷达 ${DETECTOR_ART_MODELS.radar.accent} · ` +
    `当前朝向 ${Math.round(state.angleDeg)}° · 辉光 ${state.glow ? '开' : '关'}`;
}

function drawChassisGrid(ctx: CanvasRenderingContext2D, time: number): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  drawBackdrop(ctx, w, h, 28);
  const rows: DetectorArtKind[] = ['infrared', 'radar'];
  const cellW = w / 4;
  const cellH = h / 2;
  const glow = state.glow ? 0.85 + 0.15 * Math.sin(time * 3.2) : 0;
  const pr = (state.angleDeg * Math.PI) / 180;

  rows.forEach((kind, row) => {
    const accent = kind === 'infrared' ? DETECTOR_ART_PALETTE.irLens : DETECTOR_ART_PALETTE.radarDish;
    const title = kind === 'infrared' ? '红外探测器 · 随转盘回转' : '雷达探测器 · 随转盘回转';
    ctx.fillStyle = accent;
    ctx.fillRect(14, row * cellH + 12, 4, 18);
    label(ctx, 26, row * cellH + 26, title, '#E2E8F0', 'bold 13px "Microsoft YaHei", "PingFang SC", sans-serif');

    CHASSIS_ORDER.forEach((id: ChassisId, col) => {
      const model = CHASSIS_MODELS[id];
      const mount = detectorPlatformMount(id);
      const x0 = col * cellW;
      const y0 = row * cellH;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 + 8, y0 + 40, cellW - 16, cellH - 52);

      const cx = x0 + cellW / 2;
      const cy = y0 + 40 + (cellH - 52) / 2;
      const scale = 1.62;
      paintChassis(ctx, id, { centerX: cx, centerY: cy, scale, rotation: 0, includePlatform: false });
      paintTurretPlatform(ctx, id, { centerX: cx, centerY: cy, scale, rotation: 0, platformRotation: pr });
      paintDetectorOnPlatform(ctx, id, kind, {
        centerX: cx,
        centerY: cy,
        scale,
        rotation: 0,
        platformRotation: pr,
        glow,
      });

      if (state.guides) {
        // 转盘回转圆 + 探测器安装锚点
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, mount.platformRadius * scale, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        const ax = cx + (Math.cos(pr) * mount.offset[0] - Math.sin(pr) * mount.offset[1]) * scale;
        const ay = cy + (Math.sin(pr) * mount.offset[0] + Math.cos(pr) * mount.offset[1]) * scale;
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(ax, ay, 4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      label(ctx, x0 + 16, y0 + cellH - 10, `${model.name} · 平台 R${mount.platformRadius.toFixed(1)} · 净空 ${mount.innerClearance.toFixed(2)}`, '#7F92AD', '11px Consolas, "Microsoft YaHei", monospace');
    });
  });

  chassisTelemetry.textContent =
    `四类底盘共用同一安装口径：转盘正前方盘缘（锚点距转盘中心 = 平台半径 + 护环外扩 + 3.0）· ` +
    `当前转盘朝向 ${Math.round(state.angleDeg)}° · 探测器随转盘一起旋转`;
}

function drawLayerCanvas(canvas: HTMLCanvasElement, kind: DetectorArtKind): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  drawBackdrop(ctx, w, h, 25);
  paintDetector(ctx, kind, {
    centerX: w / 2,
    centerY: h / 2,
    scale: 3.4,
    rotation: 0,
    glow: 1,
    shadow: true,
  });
}

function fillSpecs(): void {
  $('note-ir').textContent = DETECTOR_ART_MODELS.infrared.designNote;
  $('note-radar').textContent = DETECTOR_ART_MODELS.radar.designNote;

  const rows = (pairs: Array<[string, string]>, el: HTMLElement): void => {
    el.innerHTML = pairs.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  };
  rows(
    [
      ['质量 / 惯量', `${INFRARED_DETECTOR_SPEC.mass} t · I_fac ${INFRARED_DETECTOR_SPEC.inertiaFactor}`],
      ['功耗', `${INFRARED_DETECTOR_SPEC.powerDraw} PU`],
      ['扫描 / 射程', `±${INFRARED_DETECTOR_SPEC.halfAngleDeg}° · ${INFRARED_DETECTOR_SPEC.range} 格`],
      ['速度 / 记忆', `光速往复 · ${INFRARED_DETECTOR_SPEC.contactHold}s`],
      ['敌我识别', '无（iff = unknown）'],
    ],
    $('spec-ir'),
  );
  rows(
    [
      ['质量 / 惯量', `${RADAR_DETECTOR_SPEC.mass} t · I_fac ${RADAR_DETECTOR_SPEC.inertiaFactor}`],
      ['功耗', `${RADAR_DETECTOR_SPEC.powerDraw} PU`],
      ['辐射 / 射程', `360° 圆波 · ${RADAR_DETECTOR_SPEC.range} 格`],
      ['脉冲 / 记忆', `${RADAR_DETECTOR_SPEC.pulseInterval}s · ${RADAR_DETECTOR_SPEC.contactHold}s`],
      ['敌我识别', '有（friendly / enemy）'],
    ],
    $('spec-radar'),
  );
}

let lastTime = performance.now();
function tick(now: number): void {
  const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  if (state.auto) {
    state.angleDeg = (state.angleDeg + dt * 42) % 360;
    angleInput.value = String(Math.round(state.angleDeg));
    angleOut.textContent = `${Math.round(state.angleDeg)}°`;
  }
  const pairCtx = pairCanvas.getContext('2d');
  const chassisCtx = chassisCanvas.getContext('2d');
  if (pairCtx) drawPair(pairCtx, now / 1000);
  if (chassisCtx) drawChassisGrid(chassisCtx, now / 1000);
  requestAnimationFrame(tick);
}

angleInput.addEventListener('input', () => {
  state.angleDeg = Number(angleInput.value) || 0;
  angleOut.textContent = `${Math.round(state.angleDeg)}°`;
  autoCheck.checked = false;
  state.auto = false;
});
guidesCheck.addEventListener('change', () => {
  state.guides = guidesCheck.checked;
});
autoCheck.addEventListener('change', () => {
  state.auto = autoCheck.checked;
});
glowCheck.addEventListener('change', () => {
  state.glow = glowCheck.checked;
});

fillSpecs();
drawLayerCanvas(layerIr, 'infrared');
drawLayerCanvas(layerRadar, 'radar');
requestAnimationFrame(tick);
(window as unknown as { __detectorPreviewReady?: boolean }).__detectorPreviewReady = true;
