/**
 * 炮台转盘探测器美术建模与贴图自动化测试
 *
 * 全部在 Node 环境运行（无 DOM / Canvas 依赖）：
 * 1. 母版与比例：64 × 64 母版、锚点 (32, 32) = 安装中心、4× 输出 256 × 256，与底盘母版 1:1 同尺度；
 * 2. 两种器件模型齐全且与规格标定对应：红外（陶瓷扫描头 + 琥珀橙镜头 + 5 片散热鳍片 + ±30° 扇扫刻线）、
 *    雷达（8 段陶瓷外环 + 8 向阵元刻度 + 十字馈线 + 四段青辉光环 + 中央发射阵 + 接线舱），雷达体量明显更大；
 * 3. 色板与底盘 / 武器同一套精密沙盘色系，红外暖橙 / 雷达冷青识别色区分明显；
 * 4. 转盘安装位置：固定在转盘正前方盘缘、随转盘一起绕转盘中心回转，四类底盘均避开炮塔接口座圈且不超出车体前缘；
 * 5. 模块边界：建模层零 DOM、只依赖规格与底盘模型；贴图层只引用本目录与底盘类型，不触碰整合版 / 渲染 / 音频；
 * 6. 烘焙产物：detector-infrared.png / detector-radar.png / detectors-atlas.png / detectors-sheet.png
 *    与 detectors-atlas.json 元数据一致。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DETECTOR_ART_ANCHOR,
  DETECTOR_ART_MASTER_SIZE,
  DETECTOR_ART_MODELS,
  DETECTOR_ART_MOUNT_INSET,
  DETECTOR_ART_ORDER,
  DETECTOR_ART_PALETTE,
  DETECTOR_ART_TEXTURE_SCALE,
  DETECTOR_ART_TEXTURE_SIZE,
  DETECTOR_PLATFORM_ARMOR_RIM_EXTRA,
  INFRARED_DETECTOR_ART,
  RADAR_DETECTOR_ART,
  detectorArtModelOf,
  detectorPlatformMount,
  localToDetectorTexture,
} from '../src/detectorArt/detectorArtModel';
import {
  DETECTOR_ART_TEXTURE_META,
  platformPointToWorld,
} from '../src/detectorArt/detectorArtTexture';
import { CHASSIS_MODELS, CHASSIS_ORDER, type ChassisId } from '../src/chassis/chassisModel';
import { CHASSIS_PALETTE } from '../src/chassis/chassisTexture';
import { WEAPON_PALETTE } from '../src/weapons/weaponTexture';
import {
  DETECTOR_LIGHT_SPEED,
  INFRARED_DETECTOR_SPEC,
  RADAR_DETECTOR_SPEC,
} from '../src/turret/detector';

import { near, readPngHeader } from './helpers/common';
const root = process.cwd();

describe('炮台转盘探测器美术建模与贴图', () => {
  it('母版与比例：64 母版、锚点 (32, 32)、4× 输出 256，与底盘母版 1:1 同尺度', () => {
    assert.equal(DETECTOR_ART_MASTER_SIZE, 64);
    assert.deepEqual([...DETECTOR_ART_ANCHOR], [32, 32]);
    assert.equal(DETECTOR_ART_TEXTURE_SIZE, 256);
    assert.equal(DETECTOR_ART_TEXTURE_SCALE, 4);
    assert.equal(DETECTOR_ART_MOUNT_INSET, 3.0);
    assert.equal(DETECTOR_PLATFORM_ARMOR_RIM_EXTRA, 2.75);

    assert.equal(DETECTOR_ART_TEXTURE_META.masterSize, 64);
    assert.deepEqual(DETECTOR_ART_TEXTURE_META.anchor, { x: 32, y: 32 });
    assert.equal(DETECTOR_ART_TEXTURE_META.pixels, 256);
    assert.equal(DETECTOR_ART_TEXTURE_META.scale, 4);

    // 母版局部坐标 → 贴图像素坐标（锚点在 256 贴图正中 (128,128)）
    assert.deepEqual(localToDetectorTexture([0, 0], 256), { x: 128, y: 128 });
    assert.deepEqual(localToDetectorTexture([10, -4], 256), { x: 168, y: 112 });
    assert.deepEqual(localToDetectorTexture([0, 0], 64), { x: 32, y: 32 });
  });

  it('两种器件模型齐全且与规格标定对应：红外轻量、雷达厚重', () => {
    assert.deepEqual([...DETECTOR_ART_ORDER], ['infrared', 'radar']);
    assert.equal(detectorArtModelOf('infrared'), INFRARED_DETECTOR_ART);
    assert.equal(detectorArtModelOf('radar'), RADAR_DETECTOR_ART);
    assert.equal(INFRARED_DETECTOR_ART.id, INFRARED_DETECTOR_SPEC.id);
    assert.equal(RADAR_DETECTOR_ART.id, RADAR_DETECTOR_SPEC.id);
    assert.equal(INFRARED_DETECTOR_ART.name, '红外探测器');
    assert.equal(RADAR_DETECTOR_ART.name, '雷达探测器');
    assert.equal(INFRARED_DETECTOR_ART.accent, DETECTOR_ART_PALETTE.irLens);
    assert.equal(RADAR_DETECTOR_ART.accent, DETECTOR_ART_PALETTE.radarDish);
    assert.ok(INFRARED_DETECTOR_ART.designNote.length > 20);
    assert.ok(RADAR_DETECTOR_ART.designNote.length > 20);
    assert.ok(INFRARED_DETECTOR_ART.nameEn.length > 3 && RADAR_DETECTOR_ART.nameEn.length > 3);

    // 红外：扇扫刻线角度直接取自规格半角（±30°）
    const ir = INFRARED_DETECTOR_ART;
    assert.equal(ir.scanFan.halfAngleDeg, INFRARED_DETECTOR_SPEC.halfAngleDeg);
    assert.equal(ir.scanFan.halfAngleDeg, 30);
    assert.equal(ir.coolingFins.count, 5);
    assert.ok(ir.lens.hotRadius > 0 && ir.lens.hotRadius < ir.lens.ringRadius);
    assert.ok(ir.lens.ringRadius < ir.lens.halfH, '镜头环应落在镜片内');
    // 镜头窗口完整落在陶瓷外壳内
    assert.ok(ir.lens.centerX + ir.lens.halfW <= ir.hood.centerX + ir.hood.halfW + 1e-9);
    assert.ok(ir.lens.centerX - ir.lens.halfW >= ir.hood.centerX - ir.hood.halfW - 1e-9);
    assert.ok(ir.lens.halfH < ir.hood.halfH);
    // 散热鳍片在外壳后段
    assert.ok(ir.coolingFins.toX < ir.lens.centerX - ir.lens.halfW);
    assert.ok(ir.coolingFins.fromX >= ir.hood.centerX - ir.hood.halfW);
    assert.ok(ir.coolingFins.halfSpanY < ir.hood.halfH);
    // 扇扫刻线在底座前端且不出底座
    const halfRad = (ir.scanFan.halfAngleDeg * Math.PI) / 180;
    assert.ok(ir.scanFan.originX + Math.cos(halfRad) * ir.scanFan.length <= ir.base.halfW - 0.1);
    assert.ok(ir.scanFan.originX + ir.scanFan.length <= ir.base.halfW - 0.05);
    // 状态灯在外壳内
    assert.ok(Math.abs(ir.statusLed.x) + ir.statusLed.radius < ir.hood.halfW + Math.abs(ir.hood.centerX));
    assert.ok(Math.abs(ir.statusLed.y) + ir.statusLed.radius < ir.hood.halfH);
    // 外接矩形 / 回转半径与底座同口径
    assert.equal(ir.footprint.minX, -ir.base.halfW);
    assert.equal(ir.footprint.maxX, ir.base.halfW);
    assert.equal(ir.footprint.maxY, ir.base.halfH + ir.base.clampLug);
    near(ir.sweptRadius, Math.hypot(ir.base.halfW, ir.base.halfH + ir.base.clampLug), 1e-12);
    assert.ok(ir.sweptRadius < DETECTOR_ART_ANCHOR[0] - 4, '器件应完整落在 64 母版内并留安全边');

    // 雷达：8 段外环 / 8 向刻度 / 十字馈线 / 四段光环 / 中央发射阵
    const radar = RADAR_DETECTOR_ART;
    assert.equal(radar.dish.segments, 8);
    assert.equal(radar.dish.gapDeg, 4);
    assert.equal(radar.ticks.count, 8);
    assert.equal(radar.struts.count, 4);
    assert.equal(radar.emitters.arcs, 4);
    assert.equal(radar.emitters.spanDeg, 54);
    assert.ok(radar.dish.innerRadius < radar.dish.outerRadius);
    assert.ok(radar.emitterCore.radius < radar.dish.innerRadius);
    assert.ok(radar.emitterCore.coreDotRadius < radar.emitterCore.hotRadius);
    assert.ok(radar.emitterCore.hotRadius < radar.emitterCore.radius);
    assert.ok(radar.emitters.arcRadius > radar.emitterCore.radius, '光环在中央发射阵外侧');
    assert.ok(radar.emitters.arcRadius < radar.ticks.innerRadius, '光环在阵元刻度内侧');
    assert.ok(radar.ticks.innerRadius < radar.ticks.outerRadius);
    assert.ok(radar.ticks.outerRadius <= radar.dish.innerRadius + 0.1);
    assert.ok(radar.dish.centerX + radar.dish.outerRadius <= radar.base.halfW, '天线盘不超出底座');
    assert.ok(Math.abs(radar.connector.centerX) + radar.connector.halfW <= radar.base.halfW + 1e-9);
    assert.equal(radar.footprint.maxX, radar.base.halfW);
    near(radar.sweptRadius, Math.hypot(radar.base.halfW, radar.base.halfH + radar.base.clampLug), 1e-12);
    assert.ok(radar.sweptRadius < DETECTOR_ART_ANCHOR[0] - 4);

    // 体量与质量差对应：雷达明显比红外更大更重（0.20t > 0.08t）
    assert.ok(RADAR_DETECTOR_SPEC.mass > INFRARED_DETECTOR_SPEC.mass);
    assert.ok(radar.base.halfW > ir.base.halfW);
    assert.ok(radar.base.halfH > ir.base.halfH);
    assert.ok(radar.footprint.maxX - radar.footprint.minX > ir.footprint.maxX - ir.footprint.minX);
    assert.ok(radar.footprint.maxY - radar.footprint.minY > ir.footprint.maxY - ir.footprint.minY);
    assert.ok(radar.sweptRadius > ir.sweptRadius);
  });

  it('色板与底盘 / 武器一致，红外暖橙 / 雷达冷青识别色区分明显', () => {
    const sharedKeys = [
      'structure',
      'mechanical',
      'mechanicalHi',
      'mechanicalLight',
      'ceramic',
      'ceramicShade',
      'highlight',
      'seam',
    ] as const;
    for (const key of sharedKeys) {
      assert.equal(DETECTOR_ART_PALETTE[key], CHASSIS_PALETTE[key], `${key} 应与底盘色板一致`);
      assert.equal(DETECTOR_ART_PALETTE[key], WEAPON_PALETTE[key], `${key} 应与武器色板一致`);
    }
    for (const key of ['irLens', 'irGlow', 'irCore', 'irDeep', 'radarDish', 'radarGlow', 'radarCore', 'radarDeep'] as const) {
      assert.match(DETECTOR_ART_PALETTE[key], /^#[0-9A-F]{6}$/, `${key} 应为 6 位十六进制色`);
    }
    const rgb = (hex: string): [number, number, number] => {
      const n = Number.parseInt(hex.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const irLens = rgb(DETECTOR_ART_PALETTE.irLens);
    const radarDish = rgb(DETECTOR_ART_PALETTE.radarDish);
    assert.ok(irLens[0] > irLens[2], '红外识别色应为暖橙（红 > 蓝）');
    assert.ok(radarDish[2] > radarDish[0], '雷达识别色应为冷青（蓝 > 红）');
    assert.notEqual(DETECTOR_ART_PALETTE.irLens, DETECTOR_ART_PALETTE.radarDish);
    assert.notEqual(DETECTOR_ART_PALETTE.irLens, DETECTOR_ART_PALETTE.ceramic);
    assert.notEqual(DETECTOR_ART_PALETTE.radarDish, DETECTOR_ART_PALETTE.ceramic);
  });

  it('转盘安装位置：固定在转盘正前方盘缘、随转盘一起回转；四类底盘均避开炮塔接口座圈且不超出车体前缘', () => {
    for (const chassisId of CHASSIS_ORDER) {
      const id = chassisId as ChassisId;
      const model = CHASSIS_MODELS[id];
      const pf = model.platform;
      const mount = detectorPlatformMount(id);
      const rimExtra = pf.armoredRim ? DETECTOR_PLATFORM_ARMOR_RIM_EXTRA : 0;

      assert.equal(mount.chassisId, id);
      assert.deepEqual([...mount.platformCenter], [pf.x, pf.y]);
      assert.equal(mount.platformRadius, pf.radius);
      assert.equal(mount.rimExtra, rimExtra);
      assert.equal(mount.offset[1], pf.y, '探测器锚点位于转盘正前方中线上');
      near(mount.offset[0], pf.x + pf.radius + rimExtra + DETECTOR_ART_MOUNT_INSET, 1e-12);
      near(mount.radiusFromPlatformCenter, pf.radius + rimExtra + DETECTOR_ART_MOUNT_INSET, 1e-12);
      near(mount.offset[0], pf.x + mount.radiusFromPlatformCenter, 1e-12);
      // 底座后半压在盘缘、前半探出盘缘
      assert.ok(mount.radiusFromPlatformCenter < mount.platformRadius + rimExtra + RADAR_DETECTOR_ART.footprint.maxX);
      assert.ok(mount.radiusFromPlatformCenter > mount.platformRadius + rimExtra);

      // 最内侧边缘避开全部炮塔接口座圈（留正净空）
      near(
        mount.innerEdgeRadius,
        mount.radiusFromPlatformCenter - Math.abs(RADAR_DETECTOR_ART.footprint.minX),
        1e-12,
      );
      assert.ok(mount.innerClearance > 0, `${id} 探测器不应压到炮塔接口座圈`);
      for (const iface of model.interfaces) {
        const ifaceReachX = iface.x + iface.diameter / 2;
        assert.ok(ifaceReachX <= mount.innerEdgeRadius + 1e-9, `${id} 接口 ${iface.slotIndex} 外沿超出探测器内缘`);
      }
      // 探出盘缘后仍不超出车体装甲前缘
      const armorFront = Math.max(...model.armorHull.points.map((p) => p[0]));
      assert.ok(mount.offset[0] + RADAR_DETECTOR_ART.footprint.maxX < armorFront, `${id} 探测器探出车体前缘`);

      // 随转盘回转：转盘局部 +X 的锚点转到 90° 后位于转盘中心正侧方，距离不变
      const rotated = platformPointToWorld(id, [mount.radiusFromPlatformCenter, 0], Math.PI / 2);
      near(rotated[0], pf.x, 1e-9);
      near(rotated[1], pf.y + mount.radiusFromPlatformCenter, 1e-9);
      const atZero = platformPointToWorld(id, [mount.radiusFromPlatformCenter, 0], 0);
      near(atZero[0], mount.offset[0], 1e-12);
      near(atZero[1], mount.offset[1], 1e-12);
    }
    // 重型坦克平台带叠甲护环，安装半径相应外扩；其余三类无护环
    assert.equal(detectorPlatformMount('heavy-tank').rimExtra, 2.75);
    for (const id of ['armored-car', 'light-tank', 'medium-tank'] as const) {
      assert.equal(detectorPlatformMount(id).rimExtra, 0);
    }
  });

  it('模块边界：建模层零 DOM 且只依赖规格与底盘模型；贴图层只引用本目录与底盘类型', () => {
    const dir = path.join(root, 'src', 'detectorArt');
    const modelCode = fs.readFileSync(path.join(dir, 'detectorArtModel.ts'), 'utf8');
    const modelImports = [...modelCode.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);
    assert.ok(modelImports.length > 0);
    for (const spec of modelImports) {
      assert.ok(
        spec === '../chassis/chassisModel' || spec === '../turret/detector',
        `detectorArtModel.ts 不应依赖 ${spec}`,
      );
    }
    assert.equal(/\b(document|window)\./.test(modelCode), false, '建模层不应操作 DOM');
    assert.equal(/getContext\(|new\s+AudioContext|requestAnimationFrame/.test(modelCode), false);

    const textureCode = fs.readFileSync(path.join(dir, 'detectorArtTexture.ts'), 'utf8');
    const textureImports = [...textureCode.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);
    assert.ok(textureImports.length > 0);
    for (const spec of textureImports) {
      assert.ok(
        spec === './detectorArtModel' || spec === '../chassis/chassisModel',
        `detectorArtTexture.ts 不应依赖 ${spec}`,
      );
    }
    assert.equal(/from\s*['"]\.\.\/(game|unit|mapRenderer|turret\/detector)/.test(textureCode), false);

    const indexCode = fs.readFileSync(path.join(dir, 'index.ts'), 'utf8');
    assert.ok(indexCode.includes("export * from './detectorArtModel'"));
    assert.ok(indexCode.includes("export * from './detectorArtTexture'"));

    // 纯数据模型在无 DOM 的 Node 环境可直接运行
    assert.equal(typeof (globalThis as { document?: unknown }).document, 'undefined');
    assert.equal(DETECTOR_ART_MODELS.radar.kind, 'radar');
  });

  it('烘焙导出的 PNG 与 detectors-atlas.json 元数据一致', () => {
    const dir = path.join(root, 'public', 'assets', 'detectors');
    const jsonPath = path.join(dir, 'detectors-atlas.json');
    assert(fs.existsSync(jsonPath), '缺少 detectors-atlas.json，请先运行 npm run bake:detectors');
    const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

    // 元数据
    assert.equal(json.meta.image, 'detectors-atlas.png');
    assert.equal(json.meta.format, 'RGBA');
    assert.deepEqual(json.meta.size, { w: 512, h: 256 });
    assert.equal(json.meta.masterSize, 64);
    assert.equal(json.meta.frameSize, 256);
    assert.equal(json.meta.scale, 4);
    assert.deepEqual(json.meta.anchor, { x: 128, y: 128 });
    assert.deepEqual(json.meta.anchorMaster, { x: 32, y: 32 });
    assert.equal(json.meta.facing, '+X (right, rotation = 0)');
    assert.ok(json.meta.compose.includes('转盘'));

    // 器件规格与 src/turret/detector.ts 同口径
    const ir = json.devices.infrared;
    assert.equal(ir.id, INFRARED_DETECTOR_SPEC.id);
    assert.equal(ir.name, INFRARED_DETECTOR_SPEC.name);
    assert.equal(ir.kind, 'infrared');
    assert.equal(ir.accent, '#FF7A2F');
    assert.equal(ir.mass, 0.08);
    assert.equal(ir.inertiaFactor, 1.0);
    assert.equal(ir.powerDraw, 0.01);
    assert.equal(ir.mountType, 'universal');
    assert.equal(ir.range, 80);
    assert.equal(ir.halfAngleDeg, 30);
    assert.equal(ir.sweepSpeed, DETECTOR_LIGHT_SPEED);
    assert.equal(ir.contactHold, 0.5);
    assert.equal(ir.hasIff, false);
    assert.deepEqual(ir.footprint, INFRARED_DETECTOR_ART.footprint);
    near(ir.sweptRadius, INFRARED_DETECTOR_ART.sweptRadius, 1e-12);

    const radar = json.devices.radar;
    assert.equal(radar.id, RADAR_DETECTOR_SPEC.id);
    assert.equal(radar.name, RADAR_DETECTOR_SPEC.name);
    assert.equal(radar.kind, 'radar');
    assert.equal(radar.accent, '#22D3EE');
    assert.equal(radar.mass, 0.2);
    assert.equal(radar.inertiaFactor, 1.05);
    assert.equal(radar.powerDraw, 0.025);
    assert.equal(radar.mountType, 'universal');
    assert.equal(radar.range, 60);
    assert.equal(radar.pulseInterval, 1.0);
    assert.equal(radar.waveSpeed, DETECTOR_LIGHT_SPEED);
    assert.equal(radar.rangeStep, 4);
    assert.equal(radar.azimuthStepDeg, 5);
    assert.equal(radar.contactHold, 2.0);
    assert.equal(radar.hasIff, true);
    assert.deepEqual(radar.footprint, RADAR_DETECTOR_ART.footprint);
    near(radar.sweptRadius, RADAR_DETECTOR_ART.sweptRadius, 1e-12);

    // 四类底盘转盘安装位置
    for (const chassisId of CHASSIS_ORDER) {
      const mount = detectorPlatformMount(chassisId as ChassisId);
      const entry = json.mounts[chassisId];
      assert.ok(entry, `缺少 ${chassisId} 安装元数据`);
      assert.deepEqual(entry.offset, [mount.offset[0], mount.offset[1]]);
      assert.equal(entry.platformRadius, mount.platformRadius);
      assert.equal(entry.rimExtra, mount.rimExtra);
      assert.equal(entry.radiusFromPlatformCenter, mount.radiusFromPlatformCenter);
      assert.ok(entry.innerClearance > 0);
      const frameEntry = json.frames.radar.platformMounts[chassisId];
      assert.deepEqual(frameEntry.offsetAtScale, { x: mount.offset[0] * 4, y: mount.offset[1] * 4 });
    }

    // 帧与单帧 PNG
    assert.deepEqual(Object.keys(json.frames).sort(), ['infrared', 'radar']);
    const expected: Array<[string, number]> = [
      ['infrared', 0],
      ['radar', 256],
    ];
    for (const [kind, fx] of expected) {
      const frame = json.frames[kind];
      assert.equal(frame.file, `detector-${kind}.png`);
      assert.equal(frame.kind, kind);
      assert.deepEqual(frame.frame, { x: fx, y: 0, w: 256, h: 256 });
      assert.deepEqual(frame.anchor, { x: 128, y: 128 });
      assert.deepEqual(frame.anchorNorm, { x: 0.5, y: 0.5 });
      assert.equal(frame.facing, '+X (right, rotation = 0)');
      assert.equal(frame.shadowIncluded, true);
      const file = path.join(dir, `detector-${kind}.png`);
      assert(fs.existsSync(file), `缺少 detector-${kind}.png`);
      const header = readPngHeader(file);
      assert.equal(header.width, 256);
      assert.equal(header.height, 256);
      assert.equal(header.colorType, 6, `detector-${kind}.png 应为 RGBA`);
    }

    // 图集与总图
    const atlasHeader = readPngHeader(path.join(dir, 'detectors-atlas.png'));
    assert.equal(atlasHeader.width, 512);
    assert.equal(atlasHeader.height, 256);
    assert.equal(atlasHeader.colorType, 6, '图集应为 RGBA PNG');

    const sheetHeader = readPngHeader(path.join(dir, 'detectors-sheet.png'));
    assert.equal(sheetHeader.width, 1600);
    assert.equal(sheetHeader.height, 1000);
    assert.equal(sheetHeader.colorType, 6, '总图应为 RGBA PNG');
  });
});
