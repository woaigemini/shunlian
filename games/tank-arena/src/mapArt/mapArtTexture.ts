/**
 * 地图美术程序化贴图层（Canvas 2D，256×256 母版可无缝平铺）
 *
 * 与 mapArtModel 的建模数据一一对应：
 * - paintGroundTile / renderGroundTileCanvas：7 张主题地图的基础地面贴图；
 * - paintTerrainTile / renderTerrainTileCanvas：12 种非基础地形贴图；
 * - paintWallTile / renderWallTileCanvas：7 种墙体材质贴图（全部可摧毁，均含 完好/受损/濒毁 3 档）。
 *
 * 无缝平铺约定：
 * - 所有周期图案（分缝、波纹、木板、砖行、沙袋行、警示条）的周期数整除 256；
 * - 所有随机元素（颗粒、树冠、裂纹、破损缺口）用固定种子生成，且跨边缘时按环面平移补画（±256）；
 * - 因此烘焙出的任意一张 256×256 贴图以 repeat 平铺时四边完全连续。
 */

import type { BiomeId } from '../mapTerrain';
import {
  MAP_ART_TILE_SIZE,
  TERRAIN_ATLAS_COLS,
  TERRAIN_ATLAS_HEIGHT,
  TERRAIN_ATLAS_ROWS,
  TERRAIN_ATLAS_WIDTH,
  WALL_ATLAS_COLS,
  WALL_ATLAS_HEIGHT,
  WALL_ATLAS_ROWS,
  WALL_ATLAS_WIDTH,
  type ArtLayer,
  type GroundArtModel,
  type TerrainArtModel,
  type WallArtModel,
  getGroundArt,
  getTerrainArt,
  getWallArt,
} from './mapArtModel';

const TAU = Math.PI * 2;
const MASTER = MAP_ART_TILE_SIZE;

export const MAP_ART_TEXTURE_META = {
  /** 母版边长（贴图可无缝平铺的单元尺寸） */
  tileSize: MASTER,
  terrainAtlas: {
    cols: TERRAIN_ATLAS_COLS,
    rows: TERRAIN_ATLAS_ROWS,
    width: TERRAIN_ATLAS_WIDTH,
    height: TERRAIN_ATLAS_HEIGHT,
  },
  wallAtlas: {
    cols: WALL_ATLAS_COLS,
    rows: WALL_ATLAS_ROWS,
    width: WALL_ATLAS_WIDTH,
    height: WALL_ATLAS_HEIGHT,
  },
} as const;

export interface TilePaintOptions {
  /** 目标画布边长（像素），默认 256（2× 烘焙即 512 视需要） */
  size?: number;
}

/* ───────────────────────── 基础工具 ───────────────────────── */

/** 确定性二维哈希（0..1）：让跨贴图边界被切开的同一块砖/沙袋两侧取到相同色调 */
export function hash01(a: number, b: number): number {
  let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 1, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function toHex(r: number, g: number, b: number): string {
  const c = (v: number): string => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** 两色线性混合：t=0 取 a，t=1 取 b */
export function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  const k = Math.max(0, Math.min(1, t));
  return toHex(ar + (br - ar) * k, ag + (bg - ag) * k, ab + (bb - ab) * k);
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

/** 环面平移偏移：元素半径 r 靠近贴图边缘时，在另一侧补画一份以保持无缝 */
function wrapOffsets(pos: number, r: number, S: number): number[] {
  const out = [0];
  if (pos - r < 0) out.push(S);
  if (pos + r > S) out.push(-S);
  return out;
}

function forWrapped(x: number, y: number, r: number, S: number, fn: (px: number, py: number) => void): void {
  for (const dx of wrapOffsets(x, r, S)) {
    for (const dy of wrapOffsets(y, r, S)) fn(x + dx, y + dy);
  }
}

interface PaintEnv {
  readonly ctx: CanvasRenderingContext2D;
  readonly S: number;
  readonly baseColor: string;
  readonly altColor: string;
  readonly accentColor: string;
  readonly edgeColor: string;
}

/* ───────────────────────── 图案层绘制 ───────────────────────── */

function paintLayer(env: PaintEnv, layer: ArtLayer): void {
  const { ctx, S } = env;
  const rng = mulberry32(layer.seed ?? 1);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  ctx.shadowBlur = 0;

  switch (layer.kind) {
    case 'grain': {
      const baseR = layer.size ?? 2;
      ctx.fillStyle = rgba(layer.color, layer.alpha);
      for (let i = 0; i < layer.count; i += 1) {
        const x = rng() * S;
        const y = rng() * S;
        const r = baseR * (0.55 + rng() * 0.9);
        forWrapped(x, y, r, S, (px, py) => {
          ctx.beginPath();
          ctx.arc(px, py, r, 0, TAU);
          ctx.fill();
        });
      }
      break;
    }

    case 'speckle': {
      const baseR = layer.size ?? 40;
      for (let i = 0; i < layer.count; i += 1) {
        const x = rng() * S;
        const y = rng() * S;
        const r = baseR * (0.7 + rng() * 0.6);
        forWrapped(x, y, r, S, (px, py) => {
          const g = ctx.createRadialGradient(px, py, 0, px, py, r);
          g.addColorStop(0, rgba(layer.color, layer.alpha));
          g.addColorStop(0.62, rgba(layer.color, layer.alpha * 0.55));
          g.addColorStop(1, rgba(layer.color, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(px, py, r, 0, TAU);
          ctx.fill();
        });
      }
      break;
    }

    case 'ripples': {
      const rows = Math.max(1, Math.round(layer.count));
      const rowH = S / rows;
      const amp = (layer.size ?? 32) * 0.16;
      const cycles = 2 + ((layer.seed ?? 0) % 2);
      ctx.strokeStyle = rgba(layer.color, layer.alpha);
      ctx.lineWidth = layer.weight ?? 2.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 0; i < rows; i += 1) {
        const y0 = (i + 0.5) * rowH;
        const phase = i * 1.7 + ((layer.seed ?? 0) % 7) * 0.6;
        ctx.beginPath();
        for (let sx = 0; sx <= S; sx += 4) {
          const t = sx / S;
          const y = y0 + Math.sin(t * TAU * cycles + phase) * amp;
          if (sx === 0) ctx.moveTo(sx, y);
          else ctx.lineTo(sx, y);
        }
        ctx.stroke();
      }
      break;
    }

    case 'waves': {
      const size = layer.size ?? 40;
      ctx.strokeStyle = rgba(layer.color, layer.alpha);
      ctx.lineWidth = layer.weight ?? 2.4;
      ctx.lineCap = 'round';
      for (let i = 0; i < layer.count; i += 1) {
        const x = rng() * S;
        const y = rng() * S;
        const len = size * (0.7 + rng() * 0.6);
        const bend = (rng() - 0.5) * len * 0.4;
        const dir = rng() < 0.5 ? 1 : -1;
        forWrapped(x, y, len * 0.7, S, (px, py) => {
          ctx.beginPath();
          ctx.moveTo(px - len / 2, py);
          ctx.quadraticCurveTo(px, py + bend * dir, px + len / 2, py);
          ctx.stroke();
        });
      }
      break;
    }

    case 'cracks': {
      const size = layer.size ?? 48;
      ctx.strokeStyle = rgba(layer.color, layer.alpha);
      ctx.lineWidth = layer.weight ?? 1.8;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 0; i < layer.count; i += 1) {
        const margin = size * 1.5;
        let x = margin + rng() * (S - margin * 2);
        let y = margin + rng() * (S - margin * 2);
        let ang = rng() * TAU;
        ctx.beginPath();
        ctx.moveTo(x, y);
        const segs = 3 + Math.floor(rng() * 2);
        for (let s = 0; s < segs; s += 1) {
          ang += (rng() - 0.5) * 1.2;
          const l = size * (0.18 + rng() * 0.16);
          x += Math.cos(ang) * l;
          y += Math.sin(ang) * l;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      break;
    }

    case 'fractures': {
      const size = layer.size ?? 52;
      ctx.strokeStyle = rgba(layer.color, layer.alpha);
      ctx.lineWidth = layer.weight ?? 1.8;
      ctx.lineCap = 'round';
      for (let i = 0; i < layer.count; i += 1) {
        const margin = size * 0.62;
        const cx = margin + rng() * (S - margin * 2);
        const cy = margin + rng() * (S - margin * 2);
        const ang = rng() * Math.PI;
        const len = size * (0.55 + rng() * 0.45);
        const dx = Math.cos(ang) * len;
        const dy = Math.sin(ang) * len;
        const bend = (rng() - 0.5) * len * 0.3;
        const nx = (-dy / len) * bend;
        const ny = (dx / len) * bend;
        ctx.beginPath();
        ctx.moveTo(cx - dx, cy - dy);
        ctx.quadraticCurveTo(cx + nx, cy + ny, cx + dx, cy + dy);
        ctx.stroke();
      }
      break;
    }

    case 'bands': {
      const angleDeg = layer.angleDeg ?? 0;
      ctx.strokeStyle = rgba(layer.color, layer.alpha);
      ctx.lineCap = 'round';
      if (angleDeg === 0) {
        // 纵向等距条带（车辙等）：沿整列贯通，天然无缝
        const n = Math.max(1, Math.round(layer.count));
        ctx.lineWidth = layer.size ?? 30;
        for (let i = 0; i < n; i += 1) {
          const x = (i + 0.5) * (S / n);
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, S);
          ctx.stroke();
        }
      } else {
        const rad = (angleDeg * Math.PI) / 180;
        const width = layer.size ?? 30;
        ctx.lineWidth = width;
        for (let i = 0; i < layer.count; i += 1) {
          const x = rng() * S;
          const y = rng() * S;
          const len = S * (0.85 + rng() * 0.45);
          const dx = Math.cos(rad) * (len / 2);
          const dy = Math.sin(rad) * (len / 2);
          forWrapped(x, y, len / 2 + width / 2, S, (px, py) => {
            ctx.beginPath();
            ctx.moveTo(px - dx, py - dy);
            ctx.lineTo(px + dx, py + dy);
            ctx.stroke();
          });
        }
      }
      break;
    }

    case 'planks': {
      const rows = Math.max(1, Math.round(layer.count));
      const rowH = S / rows;
      const seam = layer.weight ?? 2.2;
      for (let r = 0; r < rows; r += 1) {
        const y = r * rowH;
        ctx.fillStyle = mixHex(env.baseColor, env.altColor, rng() * 0.85);
        ctx.fillRect(0, y, S, rowH);
        // 木纹细线（沿板长方向，周期函数保证左右连续）
        ctx.strokeStyle = rgba(layer.color, 0.24);
        ctx.lineWidth = 1.2;
        for (let g = 0; g < 3; g += 1) {
          const gy = y + rowH * (0.28 + g * 0.24) + (rng() - 0.5) * 2.4;
          const ph = r * 1.3 + g * 0.9;
          ctx.beginPath();
          for (let sx = 0; sx <= S; sx += 16) {
            const yy = gy + Math.sin((sx / S) * TAU * 2 + ph) * 1.3;
            if (sx === 0) ctx.moveTo(sx, yy);
            else ctx.lineTo(sx, yy);
          }
          ctx.stroke();
        }
        // 板端接缝（每行错开）
        const jx = (r * 97 + 37) % S;
        ctx.strokeStyle = rgba(layer.color, layer.alpha);
        ctx.lineWidth = seam;
        ctx.beginPath();
        ctx.moveTo(jx, y + 1);
        ctx.lineTo(jx, y + rowH - 1);
        ctx.stroke();
        // 钉头
        for (const nx of [jx - 9, jx + 9]) {
          ctx.fillStyle = '#3b2a1b';
          ctx.beginPath();
          ctx.arc(nx, y + rowH / 2, 2.6, 0, TAU);
          ctx.fill();
          ctx.fillStyle = 'rgba(240, 200, 140, 0.55)';
          ctx.beginPath();
          ctx.arc(nx - 0.7, y + rowH / 2 - 0.7, 1, 0, TAU);
          ctx.fill();
        }
        // 板上缘受光 + 板间深缝
        ctx.strokeStyle = rgba(mixHex(env.baseColor, '#ffffff', 0.5), 0.32);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(0, y + 2.4);
        ctx.lineTo(S, y + 2.4);
        ctx.stroke();
        ctx.strokeStyle = rgba(layer.color, layer.alpha);
        ctx.lineWidth = seam;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(S, y);
        ctx.stroke();
      }
      // 贴图下边界板缝（与下一张平铺贴图的 y=0 板缝拼成完整一条）
      ctx.strokeStyle = rgba(layer.color, layer.alpha);
      ctx.lineWidth = seam;
      ctx.beginPath();
      ctx.moveTo(0, S);
      ctx.lineTo(S, S);
      ctx.stroke();
      break;
    }

    case 'tufts': {
      const size = layer.size ?? 8;
      ctx.lineCap = 'round';
      for (let i = 0; i < layer.count; i += 1) {
        const x = rng() * S;
        const y = rng() * S;
        const r = size * (0.7 + rng() * 0.6);
        const blades = 3 + Math.floor(rng() * 2);
        const specs = Array.from({ length: blades }, () => ({
          ang: -Math.PI / 2 + (rng() - 0.5) * 1.5,
          len: r * (0.7 + rng() * 0.6),
          color: rng() < 0.45 ? (layer.color2 ?? layer.color) : layer.color,
        }));
        forWrapped(x, y, r, S, (px, py) => {
          for (const b of specs) {
            ctx.strokeStyle = rgba(b.color, layer.alpha);
            ctx.lineWidth = layer.weight ?? 1.8;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(px + Math.cos(b.ang) * b.len, py + Math.sin(b.ang) * b.len);
            ctx.stroke();
          }
        });
      }
      break;
    }

    case 'leaves': {
      const size = layer.size ?? 17;
      for (let i = 0; i < layer.count; i += 1) {
        const x = rng() * S;
        const y = rng() * S;
        const r = size * (0.8 + rng() * 0.5);
        const leafCount = 5 + Math.floor(rng() * 3);
        const leaves = Array.from({ length: leafCount }, () => {
          const a = rng() * TAU;
          const d = r * (0.2 + rng() * 0.55);
          return {
            ox: Math.cos(a) * d,
            oy: Math.sin(a) * d,
            rot: rng() * Math.PI,
            rx: r * (0.3 + rng() * 0.18),
            ry: r * (0.16 + rng() * 0.1),
            hi: rng() < 0.4,
          };
        });
        forWrapped(x, y, r * 1.4, S, (px, py) => {
          for (const l of leaves) {
            ctx.save();
            ctx.translate(px + l.ox, py + l.oy);
            ctx.rotate(l.rot);
            ctx.beginPath();
            ctx.ellipse(0, 0, l.rx, l.ry, 0, 0, TAU);
            ctx.fillStyle = rgba(l.hi ? (layer.color2 ?? layer.color) : layer.color, l.hi ? layer.alpha * 0.75 : layer.alpha);
            ctx.fill();
            if (l.hi) {
              ctx.strokeStyle = rgba(layer.color2 ?? layer.color, layer.alpha * 0.8);
              ctx.lineWidth = layer.weight ?? 1.4;
              ctx.stroke();
            }
            ctx.restore();
          }
        });
      }
      break;
    }

    case 'canopy': {
      const size = layer.size ?? 32;
      const canopies = Array.from({ length: layer.count }, () => ({
        x: rng() * S,
        y: rng() * S,
        r: size * (0.72 + rng() * 0.5),
        tone: rng(),
        seed: Math.floor(rng() * 1e6),
      })).sort((a, b) => a.y - b.y);
      for (const c of canopies) {
        const mid = mixHex(env.altColor, layer.color, c.tone);
        const dark = mixHex(env.edgeColor, '#000000', 0.25);
        forWrapped(c.x, c.y, c.r + 4, S, (px, py) => {
          ctx.beginPath();
          ctx.arc(px, py, c.r, 0, TAU);
          ctx.fillStyle = mid;
          ctx.fill();
          ctx.lineWidth = layer.weight ?? 2.2;
          ctx.strokeStyle = dark;
          ctx.stroke();
          // 冠心暗部
          ctx.beginPath();
          ctx.arc(px + c.r * 0.12, py + c.r * 0.14, c.r * 0.62, 0, TAU);
          ctx.fillStyle = rgba(dark, 0.45);
          ctx.fill();
          // 左上受光弧
          ctx.beginPath();
          ctx.arc(px, py, c.r * 0.78, Math.PI * 1.05, Math.PI * 1.72);
          ctx.strokeStyle = rgba(layer.color2 ?? layer.color, 0.42);
          ctx.lineWidth = Math.max(1.6, c.r * 0.11);
          ctx.lineCap = 'round';
          ctx.stroke();
          // 冠内叶点
          const lr = mulberry32(c.seed);
          ctx.fillStyle = rgba(layer.color2 ?? layer.color, 0.3);
          for (let k = 0; k < 4; k += 1) {
            const a = lr() * TAU;
            const d = c.r * (0.25 + lr() * 0.45);
            ctx.beginPath();
            ctx.arc(px + Math.cos(a) * d, py + Math.sin(a) * d, c.r * 0.1, 0, TAU);
            ctx.fill();
          }
        });
      }
      break;
    }

    case 'pebbles': {
      const size = layer.size ?? 4;
      ctx.fillStyle = rgba(layer.color, layer.alpha);
      for (let i = 0; i < layer.count; i += 1) {
        const x = rng() * S;
        const y = rng() * S;
        const rx = size * (0.65 + rng() * 0.6);
        const ry = rx * (0.6 + rng() * 0.35);
        const rot = rng() * Math.PI;
        forWrapped(x, y, rx + 1, S, (px, py) => {
          ctx.beginPath();
          ctx.ellipse(px, py, rx, ry, rot, 0, TAU);
          ctx.fill();
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
          ctx.lineWidth = 1;
          ctx.stroke();
        });
      }
      break;
    }

    case 'shards': {
      const size = layer.size ?? 15;
      for (let i = 0; i < layer.count; i += 1) {
        const x = rng() * S;
        const y = rng() * S;
        const r = size * (0.6 + rng() * 0.7);
        const sides = 3 + Math.floor(rng() * 2);
        const rot = rng() * TAU;
        const pts = Array.from({ length: sides }, (_, k) => {
          const a = rot + (k / sides) * TAU + (rng() - 0.5) * 0.6;
          const d = r * (0.55 + rng() * 0.6);
          return [Math.cos(a) * d, Math.sin(a) * d] as const;
        });
        const fill = rng() < 0.45 ? (layer.color2 ?? layer.color) : layer.color;
        forWrapped(x, y, r * 1.25, S, (px, py) => {
          ctx.beginPath();
          pts.forEach(([ox, oy], idx) => {
            if (idx === 0) ctx.moveTo(px + ox, py + oy);
            else ctx.lineTo(px + ox, py + oy);
          });
          ctx.closePath();
          ctx.fillStyle = rgba(fill, layer.alpha);
          ctx.fill();
          ctx.strokeStyle = rgba(mixHex(fill, '#ffffff', 0.4), 0.5);
          ctx.lineWidth = 1;
          ctx.stroke();
        });
      }
      break;
    }

    case 'bubbles': {
      const size = layer.size ?? 8;
      ctx.strokeStyle = rgba(layer.color, layer.alpha);
      for (let i = 0; i < layer.count; i += 1) {
        const x = rng() * S;
        const y = rng() * S;
        const r = size * (0.5 + rng() * 0.6);
        const hiStart = Math.PI * (1.0 + rng() * 0.3);
        forWrapped(x, y, r + 2, S, (px, py) => {
          ctx.lineWidth = layer.weight ?? 1.6;
          ctx.beginPath();
          ctx.arc(px, py, r, 0, TAU);
          ctx.stroke();
          ctx.lineWidth = Math.max(1, (layer.weight ?? 1.6) * 0.8);
          ctx.beginPath();
          ctx.arc(px, py, r * 0.72, hiStart, hiStart + 0.8);
          ctx.stroke();
        });
      }
      break;
    }

    case 'grid': {
      const div = Math.max(1, Math.round(layer.count));
      const cell = S / div;
      const w = layer.weight ?? 2;
      ctx.strokeStyle = rgba(layer.color, layer.alpha);
      ctx.lineWidth = w;
      // 0..div 含右/下边界：与下一张平铺贴图的 x=0 / y=0 线拼成完整线宽
      for (let i = 0; i <= div; i += 1) {
        const pos = i * cell;
        ctx.beginPath();
        ctx.moveTo(pos, 0);
        ctx.lineTo(pos, S);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, pos);
        ctx.lineTo(S, pos);
        ctx.stroke();
      }
      // 板缝右侧/下侧倒角高光（保证四边连续：仅向 + 方向偏移）
      ctx.strokeStyle = `rgba(255, 255, 255, ${(layer.alpha * 0.3).toFixed(3)})`;
      ctx.lineWidth = Math.max(1, w * 0.45);
      for (let i = 0; i < div; i += 1) {
        const pos = i * cell + w * 0.9;
        ctx.beginPath();
        ctx.moveTo(pos, 0);
        ctx.lineTo(pos, S);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, pos);
        ctx.lineTo(S, pos);
        ctx.stroke();
      }
      break;
    }

    case 'glow': {
      const size = layer.size ?? 2.4;
      for (let i = 0; i < layer.count; i += 1) {
        const x = rng() * S;
        const y = rng() * S;
        const r = size * (0.7 + rng() * 0.8);
        forWrapped(x, y, r * 4, S, (px, py) => {
          const g = ctx.createRadialGradient(px, py, 0, px, py, r * 4);
          g.addColorStop(0, rgba(layer.color, layer.alpha));
          g.addColorStop(0.35, rgba(layer.color, layer.alpha * 0.5));
          g.addColorStop(1, rgba(layer.color, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(px, py, r * 4, 0, TAU);
          ctx.fill();
          ctx.fillStyle = `rgba(255, 255, 255, ${(layer.alpha * 0.75).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px, py, r * 0.55, 0, TAU);
          ctx.fill();
        });
      }
      break;
    }
  }

  ctx.restore();
}

function paintLayers(env: PaintEnv, layers: readonly ArtLayer[]): void {
  for (const layer of layers) paintLayer(env, layer);
}

/* ───────────────────────── 地形 / 地面贴图入口 ───────────────────────── */

function paintTerrainArt(ctx: CanvasRenderingContext2D, model: TerrainArtModel, size: number): void {
  const k = size / MASTER;
  ctx.save();
  ctx.scale(k, k);
  ctx.fillStyle = model.baseColor;
  ctx.fillRect(0, 0, MASTER, MASTER);
  const env: PaintEnv = {
    ctx,
    S: MASTER,
    baseColor: model.baseColor,
    altColor: model.altColor,
    accentColor: model.accentColor,
    edgeColor: model.edgeColor,
  };
  paintLayers(env, model.layers);
  ctx.restore();
}

function paintGroundArt(ctx: CanvasRenderingContext2D, model: GroundArtModel, size: number): void {
  const k = size / MASTER;
  ctx.save();
  ctx.scale(k, k);
  ctx.fillStyle = model.baseColor;
  ctx.fillRect(0, 0, MASTER, MASTER);
  const env: PaintEnv = {
    ctx,
    S: MASTER,
    baseColor: model.baseColor,
    altColor: model.altColor,
    accentColor: model.accentColor,
    edgeColor: model.accentColor,
  };
  paintLayers(env, model.layers);
  ctx.restore();
}

/** 在给定上下文（任意尺寸，按 size 缩放）上绘制一张主题地面贴图 */
export function paintGroundTile(ctx: CanvasRenderingContext2D, biome: BiomeId, opts: TilePaintOptions = {}): void {
  paintGroundArt(ctx, getGroundArt(biome), opts.size ?? MASTER);
}

/** 在给定上下文上绘制一张地形贴图 */
export function paintTerrainTile(ctx: CanvasRenderingContext2D, key: string, opts: TilePaintOptions = {}): void {
  paintTerrainArt(ctx, getTerrainArt(key), opts.size ?? MASTER);
}

/* ───────────────────────── 墙体材质贴图 ───────────────────────── */

function paintWoodPattern(ctx: CanvasRenderingContext2D, S: number, m: WallArtModel): void {
  const rows = Math.max(1, Math.round(S / m.unitH)); // 4 行木板（沿墙厚方向堆叠）
  const bh = S / rows; // 64
  const bw = m.unitW; // 128（板长，沿墙走向）
  const perRow = Math.max(1, Math.round(S / bw));
  // 深色板缝底板
  ctx.fillStyle = mixHex(m.seamColor, '#000000', 0.35);
  ctx.fillRect(0, 0, S, S);
  for (let r = 0; r < rows; r += 1) {
    const y = r * bh;
    const shift = m.stagger && r % 2 === 1 ? bw / 2 : 0;
    for (let k = -1; k <= perRow; k += 1) {
      const x = k * bw + shift;
      const boardIdx = ((k % perRow) + perRow) % perRow;
      const tone = hash01(r * 71 + 13, boardIdx * 29 + 7);
      const base = mixHex(m.baseColor, m.altColor, tone * 0.85);
      const bx = x + 1.4;
      const w = bw - 2.8;
      // 木板本体：纵向受光渐变（上亮下暗）
      const g = ctx.createLinearGradient(0, y + 1.4, 0, y + bh - 1.4);
      g.addColorStop(0, mixHex(base, m.highlightColor, 0.3));
      g.addColorStop(0.4, base);
      g.addColorStop(1, mixHex(base, '#000000', 0.22));
      ctx.fillStyle = g;
      ctx.fillRect(bx, y + 1.4, w, bh - 2.8);
      // 木纹（沿板长方向的缓波细线，周期 2 → 左右无缝）
      ctx.strokeStyle = rgba(m.seamColor, 0.3);
      ctx.lineWidth = 1.1;
      for (let gl = 0; gl < 3; gl += 1) {
        const gy = y + bh * (0.28 + gl * 0.22) + (hash01(r * 17 + gl, boardIdx * 31 + 5) - 0.5) * 4;
        const ph = r * 1.1 + boardIdx * 1.7 + gl * 0.8;
        ctx.beginPath();
        for (let sx = 0; sx <= S; sx += 16) {
          const yy = gy + Math.sin((sx / S) * TAU * 2 + ph) * 1.6;
          if (sx === 0) ctx.moveTo(sx, yy);
          else ctx.lineTo(sx, yy);
        }
        ctx.stroke();
      }
      // 木节（部分木板有）
      if (tone > 0.62) {
        const kx = bx + w * (0.32 + tone * 0.36);
        const ky = y + bh * (0.36 + tone * 0.28);
        ctx.strokeStyle = rgba(m.seamColor, 0.5);
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.ellipse(kx, ky, 5.2, 3.2, 0, 0, TAU);
        ctx.stroke();
        ctx.fillStyle = rgba(m.seamColor, 0.45);
        ctx.beginPath();
        ctx.ellipse(kx, ky, 2.4, 1.3, 0, 0, TAU);
        ctx.fill();
      }
      // 板端接缝（左右两端都画：跨贴图边界的板缝由两侧拼成完整一条）+ 钉头
      ctx.strokeStyle = rgba(m.seamColor, 0.95);
      ctx.lineWidth = 2.4;
      for (const jx of [bx, bx + w]) {
        ctx.beginPath();
        ctx.moveTo(jx, y + 1.4);
        ctx.lineTo(jx, y + bh - 1.4);
        ctx.stroke();
      }
      for (const nx of [bx + 8, bx + w - 8]) {
        for (const ny of [y + bh * 0.32, y + bh * 0.68]) {
          ctx.fillStyle = '#2b1a08';
          ctx.beginPath();
          ctx.arc(nx, ny, 2.8, 0, TAU);
          ctx.fill();
          ctx.fillStyle = 'rgba(255, 224, 170, 0.55)';
          ctx.beginPath();
          ctx.arc(nx - 0.8, ny - 0.8, 1.1, 0, TAU);
          ctx.fill();
        }
      }
      // 上缘受光 / 下缘暗边
      ctx.fillStyle = rgba(m.highlightColor, 0.34);
      ctx.fillRect(bx, y + 1.4, w, 2.2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
      ctx.fillRect(bx, y + bh - 3.8, w, 2.4);
    }
    // 板间横缝
    ctx.strokeStyle = rgba(m.seamColor, 0.95);
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(S, y);
    ctx.stroke();
  }
  // 底边横缝（与下一张平铺贴图 y=0 横缝拼成完整一条）
  ctx.strokeStyle = rgba(m.seamColor, 0.95);
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(0, S);
  ctx.lineTo(S, S);
  ctx.stroke();
  // 竖向木柱（每张 1 根：倒角高光 + 暗边 + 每行板中心一颗铆钉）
  const postX = 62;
  const postW = 26;
  const pg = ctx.createLinearGradient(postX, 0, postX + postW, 0);
  pg.addColorStop(0, mixHex(m.altColor, '#000000', 0.34));
  pg.addColorStop(0.28, mixHex(m.altColor, m.highlightColor, 0.22));
  pg.addColorStop(0.6, mixHex(m.altColor, m.baseColor, 0.4));
  pg.addColorStop(1, mixHex(m.altColor, '#000000', 0.4));
  ctx.fillStyle = pg;
  ctx.fillRect(postX, 0, postW, S);
  ctx.strokeStyle = rgba(m.seamColor, 0.95);
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(postX, 0);
  ctx.lineTo(postX, S);
  ctx.moveTo(postX + postW, 0);
  ctx.lineTo(postX + postW, S);
  ctx.stroke();
  for (let r = 0; r < rows; r += 1) {
    const ny = r * bh + bh / 2;
    ctx.fillStyle = '#2b1a08';
    ctx.beginPath();
    ctx.arc(postX + postW / 2, ny, 3.6, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 224, 170, 0.6)';
    ctx.beginPath();
    ctx.arc(postX + postW / 2 - 1, ny - 1, 1.4, 0, TAU);
    ctx.fill();
  }
}

function paintIceFacetPattern(ctx: CanvasRenderingContext2D, S: number, m: WallArtModel, rng: () => number): void {
  // 深青冰缝底（比旧版更柔和，避免冰晶块像贴了深色网格）
  ctx.fillStyle = mixHex(m.altColor, '#1e6f9e', 0.3);
  ctx.fillRect(0, 0, S, S);
  const cols = Math.max(1, Math.round(S / m.unitW));
  const rows = Math.max(1, Math.round(S / m.unitH));
  const cw = S / cols;
  const ch = S / rows;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x0 = c * cw;
      const y0 = r * ch;
      // 每 64 格一块不规则冰晶（内缩约 2px，四角随机切角），相邻冰晶之间露出深青冰缝
      const j1 = 2.5 + rng() * 4.5;
      const j2 = 2.5 + rng() * 4.5;
      const j3 = 2.5 + rng() * 4.5;
      const j4 = 2.5 + rng() * 4.5;
      const pts: Array<[number, number]> = [
        [x0 + 2 + j1, y0 + 1.8],
        [x0 + cw - 1.8, y0 + 2 + j2],
        [x0 + cw - 2 - j3, y0 + ch - 1.8],
        [x0 + 1.8, y0 + ch - 2 - j4],
      ];
      // 逐块色差：在 altColor 与 baseColor 之间取不同冷暖深浅
      const tint = mixHex(m.altColor, m.baseColor, 0.25 + rng() * 0.75);
      const deep = mixHex(tint, '#1e6f9e', 0.32);
      const g = ctx.createLinearGradient(x0, y0, x0 + cw, y0 + ch);
      g.addColorStop(0, mixHex(tint, '#ffffff', 0.42));
      g.addColorStop(0.52, tint);
      g.addColorStop(1, deep);
      ctx.fillStyle = g;
      ctx.beginPath();
      pts.forEach(([px, py], idx) => {
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fill();
      // 受光切面（左上三角）与背光切面（右下三角）
      const mid: [number, number] = [x0 + cw * (0.4 + rng() * 0.2), y0 + ch * (0.4 + rng() * 0.2)];
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.28 + rng() * 0.18).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      ctx.lineTo(pts[1][0], pts[1][1]);
      ctx.lineTo(mid[0], mid[1]);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = rgba(deep, 0.55);
      ctx.beginPath();
      ctx.moveTo(pts[2][0], pts[2][1]);
      ctx.lineTo(pts[3][0], pts[3][1]);
      ctx.lineTo(mid[0], mid[1]);
      ctx.closePath();
      ctx.fill();
      // 晶面棱线
      ctx.strokeStyle = rgba(m.highlightColor, 0.78);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      ctx.lineTo(mid[0], mid[1]);
      ctx.lineTo(pts[2][0], pts[2][1]);
      ctx.moveTo(mid[0], mid[1]);
      ctx.lineTo(pts[1][0], pts[1][1]);
      ctx.stroke();
      // 冰晶外轮廓
      ctx.strokeStyle = rgba(m.seamColor, 0.65);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      pts.forEach(([px, py], idx) => {
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.stroke();
    }
  }
  // 霜点与冰星
  for (let i = 0; i < 80; i += 1) {
    const x = rng() * S;
    const y = rng() * S;
    ctx.fillStyle = `rgba(255, 255, 255, ${(0.32 + rng() * 0.42).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, 0.8 + rng() * 1.2, 0, TAU);
    ctx.fill();
  }
  for (let i = 0; i < 8; i += 1) {
    const x = 14 + rng() * (S - 28);
    const y = 14 + rng() * (S - 28);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x - 4, y);
    ctx.lineTo(x + 4, y);
    ctx.moveTo(x, y - 4);
    ctx.lineTo(x, y + 4);
    ctx.stroke();
  }
}

function paintSandbagPattern(ctx: CanvasRenderingContext2D, S: number, m: WallArtModel): void {
  // 深色袋缝底
  ctx.fillStyle = mixHex(m.seamColor, '#000000', 0.42);
  ctx.fillRect(0, 0, S, S);
  const rows = Math.max(1, Math.round(S / m.unitH));
  const bh = S / rows;
  const bw = m.unitW;
  const perRow = Math.max(1, Math.round(S / bw));
  const cols = Math.ceil(S / bw) + 1;
  const padX = 2.2;
  const padY = 2.4;
  for (let r = 0; r < rows; r += 1) {
    const y = r * bh;
    const shift = m.stagger && r % 2 === 1 ? bw / 2 : 0;
    for (let c = -1; c < cols; c += 1) {
      const x = c * bw + shift;
      const idx = ((c % perRow) + perRow) % perRow;
      const fill = mixHex(m.baseColor, m.altColor, hash01(r * 97 + 11, idx * 23 + 5) * 0.9);
      const bx = x + padX;
      const by = y + padY;
      const w = bw - padX * 2;
      const h = bh - padY * 2;
      const rad = 10;
      // 袋底投影
      roundRectPath(ctx, bx + 1, by + 2.2, w, h, rad);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
      ctx.fill();
      // 袋体纵向受光渐变（上亮下暗 → 鼓胀感）
      const g = ctx.createLinearGradient(0, by, 0, by + h);
      g.addColorStop(0, mixHex(fill, m.highlightColor, 0.46));
      g.addColorStop(0.42, fill);
      g.addColorStop(1, mixHex(fill, m.seamColor, 0.4));
      roundRectPath(ctx, bx, by, w, h, rad);
      ctx.fillStyle = g;
      ctx.fill();
      // 麻布颗粒
      ctx.save();
      roundRectPath(ctx, bx, by, w, h, rad);
      ctx.clip();
      ctx.fillStyle = rgba(m.seamColor, 0.16);
      for (let i = 0; i < 14; i += 1) {
        const hx = bx + (((i * 37 + idx * 13 + r * 29) % 100) / 100) * w;
        const hy = by + (((i * 53 + idx * 17 + r * 41) % 100) / 100) * h;
        ctx.fillRect(hx, hy, 1.6, 1.6);
      }
      ctx.restore();
      // 顶部高光条 + 底部暗条
      roundRectPath(ctx, bx + 5, by + 2.8, w - 10, 4.2, 2.1);
      ctx.fillStyle = rgba(m.highlightColor, 0.46);
      ctx.fill();
      roundRectPath(ctx, bx + 5, by + h - 7, w - 10, 4.2, 2.1);
      ctx.fillStyle = rgba(m.seamColor, 0.3);
      ctx.fill();
      // 袋口虚线缝
      ctx.strokeStyle = rgba(m.seamColor, 0.72);
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(bx + 8, by + h / 2);
      ctx.lineTo(bx + w - 8, by + h / 2);
      ctx.stroke();
      ctx.setLineDash([]);
      // 袋体轮廓
      roundRectPath(ctx, bx, by, w, h, rad);
      ctx.strokeStyle = rgba(m.seamColor, 0.92);
      ctx.lineWidth = 1.9;
      ctx.stroke();
    }
  }
}

function paintBrickPattern(ctx: CanvasRenderingContext2D, S: number, m: WallArtModel): void {
  // 浅色灰缝底 + 细砂粒
  ctx.fillStyle = m.seamColor;
  ctx.fillRect(0, 0, S, S);
  const grainRng = mulberry32(8800 + m.wallId);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
  for (let i = 0; i < 160; i += 1) ctx.fillRect(grainRng() * S, grainRng() * S, 2, 2);
  const rows = Math.max(1, Math.round(S / m.unitH));
  const bh = S / rows;
  const bw = m.unitW;
  const perRow = Math.max(1, Math.round(S / bw));
  const cols = Math.ceil(S / bw) + 1;
  const pad = 2.4;
  for (let r = 0; r < rows; r += 1) {
    const y = r * bh;
    const shift = m.stagger && r % 2 === 1 ? bw / 2 : 0;
    for (let c = -1; c < cols; c += 1) {
      const x = c * bw + shift;
      // 以「行号 + 周期列号」哈希取色：被贴图边界切开的同一块砖两侧颜色一致
      const idx = ((c % perRow) + perRow) % perRow;
      let fill = mixHex(m.baseColor, m.altColor, hash01(r * 131 + 7, idx * 17 + 3));
      const dice = hash01(r + 91, idx + 57);
      if (dice < 0.2) fill = mixHex(fill, m.accentColor, 0.18);
      else if (dice < 0.38) fill = mixHex(fill, '#000000', 0.16);
      // 砖块底部投影（压在灰缝上，增强立体）
      roundRectPath(ctx, x + pad, y + pad + 1.6, bw - pad * 2, bh - pad * 2, 3);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
      ctx.fill();
      // 砖体
      roundRectPath(ctx, x + pad, y + pad, bw - pad * 2, bh - pad * 2, 3);
      ctx.fillStyle = fill;
      ctx.fill();
      // 上缘受光 + 下缘暗边
      ctx.fillStyle = rgba(m.highlightColor, 0.5);
      ctx.fillRect(x + pad + 2, y + pad + 1.2, bw - pad * 2 - 4, 2.8);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
      ctx.fillRect(x + pad + 2, y + bh - pad - 4, bw - pad * 2 - 4, 2.8);
      // 砖面颗粒
      ctx.fillStyle = 'rgba(0, 0, 0, 0.12)';
      for (let k = 0; k < 5; k += 1) {
        const px = x + pad + 5 + hash01(r * 31 + k, idx * 11 + 7) * (bw - pad * 2 - 10);
        const py = y + pad + 6 + hash01(r * 17 + k, idx * 13 + 3) * (bh - pad * 2 - 12);
        ctx.fillRect(px, py, 2, 2);
      }
    }
  }
}

function paintSteelPattern(ctx: CanvasRenderingContext2D, S: number, m: WallArtModel): void {
  ctx.fillStyle = m.seamColor;
  ctx.fillRect(0, 0, S, S);
  const cols = Math.max(1, Math.round(S / m.unitW)); // 2
  const rows = Math.max(1, Math.round(S / m.unitH)); // 2
  const pw = S / cols; // 128
  const ph = S / rows; // 128
  const gap = 4;
  const inset = gap / 2;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x = c * pw + inset;
      const y = r * ph + inset;
      const w = pw - gap;
      const h = ph - gap;
      const base = mixHex(m.baseColor, m.altColor, hash01(r * 53 + 9, c * 29 + 4) * 0.85);
      // 装甲大板斜向高光渐变
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, mixHex(base, m.highlightColor, 0.36));
      g.addColorStop(0.45, base);
      g.addColorStop(1, mixHex(base, '#000000', 0.28));
      roundRectPath(ctx, x, y, w, h, 4);
      ctx.fillStyle = g;
      ctx.fill();
      // 内嵌装甲框线
      roundRectPath(ctx, x + 9, y + 9, w - 18, h - 18, 2.5);
      ctx.strokeStyle = rgba(m.highlightColor, 0.26);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      // 倒角高光（左上）/ 暗边（右下）
      ctx.strokeStyle = rgba(m.highlightColor, 0.62);
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(x + 3, y + h - 5);
      ctx.lineTo(x + 3, y + 3);
      ctx.lineTo(x + w - 5, y + 3);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.beginPath();
      ctx.moveTo(x + w - 3, y + 5);
      ctx.lineTo(x + w - 3, y + h - 3);
      ctx.lineTo(x + 5, y + h - 3);
      ctx.stroke();
      // 四角铆钉
      for (const [rx, ry] of [
        [15, 15],
        [w - 15, 15],
        [15, h - 15],
        [w - 15, h - 15],
      ]) {
        ctx.fillStyle = '#0c121d';
        ctx.beginPath();
        ctx.arc(x + rx, y + ry, 4, 0, TAU);
        ctx.fill();
        ctx.fillStyle = rgba(m.highlightColor, 0.85);
        ctx.beginPath();
        ctx.arc(x + rx - 1.1, y + ry - 1.1, 1.7, 0, TAU);
        ctx.fill();
      }
      // 板中部黄黑警示条（16px 斜纹周期，整除 256 → 左右无缝）
      const by = y + h / 2 - 11;
      const bh = 22;
      ctx.save();
      roundRectPath(ctx, x, y, w, h, 4);
      ctx.clip();
      ctx.fillStyle = m.accentColor;
      ctx.fillRect(x, by, w, bh);
      ctx.fillStyle = m.seamColor;
      for (let sx = x - bh; sx < x + w + bh; sx += 16) {
        ctx.beginPath();
        ctx.moveTo(sx, by + bh);
        ctx.lineTo(sx + bh, by);
        ctx.lineTo(sx + bh + 8, by);
        ctx.lineTo(sx + 8, by + bh);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
      ctx.fillRect(x, by, w, 2);
      ctx.fillRect(x, by + bh - 2, w, 2);
      ctx.restore();
      ctx.strokeStyle = m.seamColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, by);
      ctx.lineTo(x + w, by);
      ctx.moveTo(x, by + bh);
      ctx.lineTo(x + w, by + bh);
      ctx.stroke();
    }
  }
}

function paintRockPattern(ctx: CanvasRenderingContext2D, S: number, m: WallArtModel, rng: () => number): void {
  // 深岩缝底：不规则岩块之间露出的阴影缝
  ctx.fillStyle = mixHex(m.seamColor, '#0b1220', 0.22);
  ctx.fillRect(0, 0, S, S);

  const cols = Math.max(1, Math.round(S / m.unitW)); // 4（名义岩块单元）
  const rows = Math.max(1, Math.round(S / m.unitH)); // 4
  const cw = S / cols;
  const ch = S / rows;

  interface RockSlab {
    cx: number;
    cy: number;
    radius: number;
    pts: Array<[number, number]>;
    fill: string;
    /** 最受光顶点（左上方向）与最背光顶点（右下方向）在 pts 中的下标 */
    lit: number;
    shade: number;
    cracks: Array<Array<[number, number]>>;
  }

  const slabs: RockSlab[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      // 中心在格内大幅抖动 + 半径不一并相互叠压 → 打散规则网格感，呈天然乱石堆
      const cx = (c + 0.5) * cw + (rng() - 0.5) * cw * 0.56;
      const cy = (r + 0.5) * ch + (rng() - 0.5) * ch * 0.56;
      const radius = Math.min(cw, ch) * (0.56 + rng() * 0.22);
      const n = 7 + Math.floor(rng() * 3);
      const rot = rng() * TAU;
      const tone = rng();
      const fill = mixHex(m.altColor, m.baseColor, 0.22 + tone * 0.78);
      const pts: Array<[number, number]> = [];
      for (let k = 0; k < n; k += 1) {
        const a = rot + (k / n) * TAU + (rng() - 0.5) * 0.42;
        const rr = radius * (0.7 + rng() * 0.44);
        pts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
      }
      // 左上受光 / 右下背光顶点
      let lit = 0;
      let shade = 0;
      let litScore = Infinity;
      let shadeScore = -Infinity;
      pts.forEach(([px, py], idx) => {
        const s = px + py;
        if (s < litScore) {
          litScore = s;
          lit = idx;
        }
        if (s > shadeScore) {
          shadeScore = s;
          shade = idx;
        }
      });
      // 每块 1–2 道层理短裂（相对中心预生成，环绕复制时保持一致）
      const cracks: Array<Array<[number, number]>> = [];
      const crackCount = 1 + (rng() < 0.45 ? 1 : 0);
      for (let k = 0; k < crackCount; k += 1) {
        const vi = Math.floor(rng() * n);
        const target = pts[vi];
        const start: [number, number] = [(rng() - 0.5) * radius * 0.35, (rng() - 0.5) * radius * 0.35];
        const mid: [number, number] = [
          start[0] + (target[0] - start[0]) * (0.45 + rng() * 0.15) + (rng() - 0.5) * 6,
          start[1] + (target[1] - start[1]) * (0.45 + rng() * 0.15) + (rng() - 0.5) * 6,
        ];
        const end: [number, number] = [target[0] * 0.86, target[1] * 0.86];
        cracks.push([start, mid, end]);
      }
      slabs.push({ cx, cy, radius, pts, fill, lit, shade, cracks });
    }
  }

  const traceLocal = (pts: ReadonlyArray<readonly [number, number]>, dx = 0, dy = 0, from = 0, count = pts.length): void => {
    ctx.beginPath();
    for (let i = 0; i < count; i += 1) {
      const p = pts[(from + i) % pts.length];
      const px = p[0] + dx;
      const py = p[1] + dy;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  };

  // 环绕 3×3 复制绘制：跨贴图边界的岩块在另一侧完整续接，保证 256 母版四边无缝
  for (const slab of slabs) {
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        const bx = slab.cx + ox;
        const by = slab.cy + oy;
        if (bx < -slab.radius - 8 || bx > S + slab.radius + 8 || by < -slab.radius - 8 || by > S + slab.radius + 8) continue;
        const n = slab.pts.length;
        ctx.save();
        ctx.translate(bx, by);

        // ① 落影（右下错位压在其他岩块上，形成叠压层次）
        traceLocal(slab.pts, 2.4, 3.0);
        ctx.fillStyle = 'rgba(5, 10, 18, 0.42)';
        ctx.fill();

        // ② 岩块主体：斜向受光渐变
        const g = ctx.createLinearGradient(-slab.radius * 0.6, -slab.radius * 0.6, slab.radius * 0.6, slab.radius * 0.6);
        g.addColorStop(0, mixHex(slab.fill, m.highlightColor, 0.42));
        g.addColorStop(0.55, slab.fill);
        g.addColorStop(1, mixHex(slab.fill, '#000000', 0.3));
        traceLocal(slab.pts);
        ctx.fillStyle = g;
        ctx.fill();

        // ③ 受光切面（左上相邻两个三角面）
        const litPrev = slab.pts[(slab.lit - 1 + n) % n];
        const litPt = slab.pts[slab.lit];
        const litNext = slab.pts[(slab.lit + 1) % n];
        ctx.fillStyle = rgba(m.highlightColor, 0.3);
        for (const p of [litPrev, litNext]) {
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(litPt[0], litPt[1]);
          ctx.lineTo(p[0], p[1]);
          ctx.closePath();
          ctx.fill();
        }

        // ④ 背光切面（右下相邻两个三角面）
        const shadePrev = slab.pts[(slab.shade - 1 + n) % n];
        const shadePt = slab.pts[slab.shade];
        const shadeNext = slab.pts[(slab.shade + 1) % n];
        ctx.fillStyle = 'rgba(0, 0, 0, 0.26)';
        for (const p of [shadePrev, shadeNext]) {
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(shadePt[0], shadePt[1]);
          ctx.lineTo(p[0], p[1]);
          ctx.closePath();
          ctx.fill();
        }

        // ⑤ 层理裂缝
        ctx.strokeStyle = rgba(m.seamColor, 0.56);
        ctx.lineWidth = 1.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const crack of slab.cracks) {
          ctx.beginPath();
          ctx.moveTo(crack[0][0], crack[0][1]);
          ctx.lineTo(crack[1][0], crack[1][1]);
          ctx.lineTo(crack[2][0], crack[2][1]);
          ctx.stroke();
        }

        // ⑥ 轮廓棱线：受光棱（亮）+ 背光棱（暗）+ 岩缝描边
        ctx.strokeStyle = rgba(m.highlightColor, 0.58);
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(litPrev[0], litPrev[1]);
        ctx.lineTo(litPt[0], litPt[1]);
        ctx.lineTo(litNext[0], litNext[1]);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(0, 0, 0, 0.34)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(shadePrev[0], shadePrev[1]);
        ctx.lineTo(shadePt[0], shadePt[1]);
        ctx.lineTo(shadeNext[0], shadeNext[1]);
        ctx.stroke();

        traceLocal(slab.pts);
        ctx.strokeStyle = rgba(m.seamColor, 0.88);
        ctx.lineWidth = 2.2;
        ctx.lineJoin = 'round';
        ctx.stroke();

        ctx.restore();
      }
    }
  }

  // 少量风化裂纹点缀（限制在贴图内部，不跨边）
  ctx.strokeStyle = rgba(m.seamColor, 0.62);
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  for (let i = 0; i < 4; i += 1) {
    let x = 44 + rng() * (S - 88);
    let y = 44 + rng() * (S - 88);
    let ang = rng() * Math.PI;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < 3; s += 1) {
      ang += (rng() - 0.5) * 0.8;
      const len = 8 + rng() * 8;
      x += Math.cos(ang) * len;
      y += Math.sin(ang) * len;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

function paintConcretePattern(ctx: CanvasRenderingContext2D, S: number, m: WallArtModel, rng: () => number): void {
  ctx.fillStyle = m.seamColor;
  ctx.fillRect(0, 0, S, S);
  const cols = Math.max(1, Math.round(S / m.unitW));
  const rows = Math.max(1, Math.round(S / m.unitH));
  const pw = S / cols;
  const ph = S / rows;
  const inset = 2.6;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x = c * pw + inset;
      const y = r * ph + inset;
      const w = pw - inset * 2;
      const h = ph - inset * 2;
      // 装甲混凝土面板：斜向柔光
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, mixHex(m.baseColor, m.highlightColor, 0.5));
      g.addColorStop(0.5, m.baseColor);
      g.addColorStop(1, mixHex(m.altColor, '#000000', 0.12));
      roundRectPath(ctx, x, y, w, h, 4);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.save();
      roundRectPath(ctx, x, y, w, h, 4);
      ctx.clip();
      // 混凝土细颗粒
      ctx.fillStyle = rgba(m.seamColor, 0.1);
      for (let i = 0; i < 46; i += 1) {
        ctx.beginPath();
        ctx.arc(x + rng() * w, y + rng() * h, 0.8 + rng() * 1.6, 0, TAU);
        ctx.fill();
      }
      // 内凹深钢框
      roundRectPath(ctx, x + 11, y + 11, w - 22, h - 22, 3);
      ctx.strokeStyle = rgba(m.seamColor, 0.82);
      ctx.lineWidth = 3;
      ctx.stroke();
      roundRectPath(ctx, x + 13.4, y + 13.4, w - 26.8, h - 26.8, 2);
      ctx.strokeStyle = rgba(m.highlightColor, 0.72);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      // 四角斜切钢角标
      ctx.strokeStyle = rgba(m.seamColor, 0.85);
      ctx.lineWidth = 4;
      for (const [sx, sy] of [
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ]) {
        const ax = sx > 0 ? x + 4 : x + w - 4;
        const ay = sy > 0 ? y + 4 : y + h - 4;
        ctx.beginPath();
        ctx.moveTo(ax + sx * 18, ay);
        ctx.lineTo(ax, ay);
        ctx.lineTo(ax, ay + sy * 18);
        ctx.stroke();
      }
      // 四角锚栓
      for (const [bx, by] of [
        [19, 19],
        [w - 19, 19],
        [19, h - 19],
        [w - 19, h - 19],
      ]) {
        ctx.fillStyle = m.seamColor;
        ctx.beginPath();
        ctx.arc(x + bx, y + by, 4.4, 0, TAU);
        ctx.fill();
        ctx.fillStyle = rgba(m.highlightColor, 0.85);
        ctx.beginPath();
        ctx.arc(x + bx - 1.1, y + by - 1.1, 1.8, 0, TAU);
        ctx.fill();
      }
      // 面板中心菱形铭牌
      ctx.fillStyle = rgba(m.seamColor, 0.55);
      ctx.beginPath();
      ctx.moveTo(x + w / 2, y + h / 2 - 9);
      ctx.lineTo(x + w / 2 + 9, y + h / 2);
      ctx.lineTo(x + w / 2, y + h / 2 + 9);
      ctx.lineTo(x + w / 2 - 9, y + h / 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = rgba(m.highlightColor, 0.72);
      ctx.beginPath();
      ctx.moveTo(x + w / 2, y + h / 2 - 4);
      ctx.lineTo(x + w / 2 + 4, y + h / 2);
      ctx.lineTo(x + w / 2, y + h / 2 + 4);
      ctx.lineTo(x + w / 2 - 4, y + h / 2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
}

function paintWallPattern(ctx: CanvasRenderingContext2D, S: number, m: WallArtModel, rng: () => number): void {
  switch (m.pattern) {
    case 'planks':
      paintWoodPattern(ctx, S, m);
      break;
    case 'iceFacets':
      paintIceFacetPattern(ctx, S, m, rng);
      break;
    case 'sandbagRows':
      paintSandbagPattern(ctx, S, m);
      break;
    case 'brickCourses':
      paintBrickPattern(ctx, S, m);
      break;
    case 'steelPanels':
      paintSteelPattern(ctx, S, m);
      break;
    case 'rockFacets':
      paintRockPattern(ctx, S, m, rng);
      break;
    case 'concretePanels':
      paintConcretePattern(ctx, S, m, rng);
      break;
  }
}

/** 破损叠加：裂纹 + 破口（仅可摧毁墙的受损/濒毁档位） */
function paintWallDamage(ctx: CanvasRenderingContext2D, S: number, m: WallArtModel, level: 0 | 1 | 2): void {
  const state = m.damageStates.find((s) => s.level === level) ?? m.damageStates[0];
  if (!state || (state.cracks === 0 && state.missing === 0)) return;
  const rng = mulberry32(9000 + m.wallId * 37 + level * 101);
  const crackColor = mixHex(m.seamColor, '#000000', 0.4);

  // 裂纹：限制在 [96,160] 起始，单条总长 ≤ 80，保证不跨出贴图边界
  for (let i = 0; i < state.cracks; i += 1) {
    let x = 96 + rng() * 64;
    let y = 96 + rng() * 64;
    let ang = rng() * TAU;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const segs = 4 + Math.floor(rng() * 2);
    for (let s = 0; s < segs; s += 1) {
      ang += (rng() - 0.5) * 1.2;
      const len = 8 + rng() * 8;
      x += Math.cos(ang) * len;
      y += Math.sin(ang) * len;
      ctx.lineTo(x, y);
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = rgba(crackColor, 0.92);
    ctx.lineWidth = 2.6 + rng() * 1.2;
    ctx.stroke();
    ctx.strokeStyle = rgba(m.highlightColor, 0.35);
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // 破口：深色不规则缺口 + 外缘碎屑
  const holeColor = mixHex(m.baseColor, '#080c12', 0.72);
  for (let i = 0; i < state.missing; i += 1) {
    const cx = 64 + rng() * (S - 128);
    const cy = 64 + rng() * (S - 128);
    const baseR = state.level >= 2 ? 20 + rng() * 14 : 11 + rng() * 7;
    const n = 7 + Math.floor(rng() * 3);
    const pts: Array<[number, number]> = [];
    for (let k = 0; k < n; k += 1) {
      const a = (k / n) * TAU;
      const rr = baseR * (0.72 + rng() * 0.5);
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
    ctx.beginPath();
    pts.forEach(([px, py], idx) => {
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = holeColor;
    ctx.fill();
    ctx.strokeStyle = rgba(m.seamColor, 0.9);
    ctx.lineWidth = 3;
    ctx.stroke();
    // 破口外缘碎屑
    ctx.strokeStyle = rgba(m.highlightColor, 0.42);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    for (let k = 0; k < 5; k += 1) {
      const a = rng() * TAU;
      const r0 = baseR * (1.02 + rng() * 0.18);
      const r1 = r0 + 4 + rng() * 6;
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    }
    ctx.stroke();
  }
}

function paintWallArt(ctx: CanvasRenderingContext2D, model: WallArtModel, damage: number, size: number): void {
  const maxLevel = model.damageStates[model.damageStates.length - 1].level;
  const level = Math.max(0, Math.min(maxLevel, Math.round(damage))) as 0 | 1 | 2;
  const k = size / MASTER;
  ctx.save();
  ctx.scale(k, k);
  const rng = mulberry32(7000 + model.wallId * 131);
  paintWallPattern(ctx, MASTER, model, rng);
  paintWallDamage(ctx, MASTER, model, level);
  ctx.restore();
}

/** 在给定上下文上绘制一张墙体材质贴图；damage：0 完好 / 1 受损 / 2 濒毁（不可摧毁墙始终为 0） */
export function paintWallTile(
  ctx: CanvasRenderingContext2D,
  key: string,
  damage: 0 | 1 | 2 = 0,
  opts: TilePaintOptions = {},
): void {
  paintWallArt(ctx, getWallArt(key), damage, opts.size ?? MASTER);
}

/* ───────────────────────── 画布工厂（预览 / 烘焙共用） ───────────────────────── */

function makeTileCanvas(pixelSize: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前环境不支持 Canvas 2D，无法生成地图美术贴图');
  return { canvas, ctx };
}

export function renderGroundTileCanvas(biome: BiomeId, pixelSize = MASTER): HTMLCanvasElement {
  const { canvas, ctx } = makeTileCanvas(pixelSize);
  paintGroundTile(ctx, biome, { size: pixelSize });
  return canvas;
}

export function renderTerrainTileCanvas(key: string, pixelSize = MASTER): HTMLCanvasElement {
  const { canvas, ctx } = makeTileCanvas(pixelSize);
  paintTerrainTile(ctx, key, { size: pixelSize });
  return canvas;
}

export function renderWallTileCanvas(key: string, damage: 0 | 1 | 2 = 0, pixelSize = MASTER): HTMLCanvasElement {
  const { canvas, ctx } = makeTileCanvas(pixelSize);
  paintWallTile(ctx, key, damage, { size: pixelSize });
  return canvas;
}


