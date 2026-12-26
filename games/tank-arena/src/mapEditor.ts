import {
  type LandmarkKind,
  type LandmarkRegion,
  type MapState,
  type MapWall,
  type Point,
  type TerrainShape,
  type Tool,
  clamp,
  cloneLandmarks,
  cloneMap,
  countWallBreakdown,
  dist,
  findTerrainShapeAt,
  findWallNearPoint,
  getTerrainAtPoint,
  isInsideWorld,
  isLethalAtPoint,
  parseMapJson,
  serializeMap,
  terrainShapeContains,
  wallSignedDistance,
  BORDER_THICKNESS,
} from './mapModel';
import {
  type BiomeId,
  TERRAIN_SPECS,
  WALL_BRICK,
  WALL_SPECS,
  getBiomePalette,
  getTerrainLabel,
  getTerrainSpec,
  getWallLabel,
  getWallSpec,
} from './mapTerrain';
import { MAP_CATALOG, MAP_MODULE_FILES, buildMapByBiome, getMapMeta, isBiomePresetId } from './maps';
import { getMapMusicStyle } from './maps/mapMusic';
import { MapMusicPlayer } from './maps/mapMusicPlayer';
import {
  canPlaceWallShapeAt,
  renderHoverPreview,
  renderLandmarkLabels,
  renderMapBase,
  renderVisionOverlay,
  withAlpha,
} from './mapRenderer';

type StatusTone = 'ok' | 'info' | 'warn' | 'error';
type PaletteTab = 'wall' | 'terrain' | 'marker';

interface EditorElements {
  canvas: HTMLCanvasElement;
  viewport: HTMLElement;
  shell: HTMLElement;
  boardSub: HTMLElement;
  mapDimsHint: HTMLElement;
  wallThicknessInput: HTMLInputElement;
  wallThicknessVal: HTMLElement;
  terrainWidthInput: HTMLInputElement;
  terrainWidthVal: HTMLElement;
  wallCount: HTMLElement;
  solidWallCount: HTMLElement;
  playerState: HTMLElement;
  enemyState: HTMLElement;
  coordReadout: HTMLElement;
  statusLine: HTMLElement;
  statusText: HTMLElement;
  rulerToggle: HTMLButtonElement;
  visionBtn: HTMLButtonElement;
  musicAmbientBtn: HTMLButtonElement;
  musicOffBtn: HTMLButtonElement;
  undoBtn: HTMLButtonElement;
  redoBtn: HTMLButtonElement;
  clearBtn: HTMLButtonElement;
  sampleBtn: HTMLButtonElement;
  exportBtn: HTMLButtonElement;
  importBtn: HTMLButtonElement;
  importFile: HTMLInputElement;
  copyLinkBtn: HTMLButtonElement;
  zoomOutBtn: HTMLButtonElement;
  zoomResetBtn: HTMLButtonElement;
  zoomInBtn: HTMLButtonElement;
  fitBtn: HTMLButtonElement;
  minimapCanvas: HTMLCanvasElement;
  presetMapList: HTMLElement;
  mapBrief: HTMLElement;
  mapBriefBadge: HTMLElement;
  mapBriefDims: HTMLElement;
  mapBriefTitle: HTMLElement;
  mapBriefTagline: HTMLElement;
  mapBriefList: HTMLElement;
  mapBriefRec: HTMLElement;
  mapBriefVision: HTMLElement;
  mapFilesNote: HTMLElement;
  brushGrid: HTMLElement;
  brushDetail: HTMLElement;
  landmarkPanel: HTMLElement;
  landmarkNameInput: HTMLInputElement;
  landmarkKindSelect: HTMLSelectElement;
  landmarkList: HTMLElement;
  legendContent: HTMLElement;
  paletteTabButtons: HTMLButtonElement[];
}

interface PanState {
  pointerId: number;
  startX: number;
  startY: number;
  scrollLeft: number;
  scrollTop: number;
}

const MAP_DRAFT_KEY_PREFIX = 'tank-arena.continuous-map.v3.';
const LAST_MAP_KEY = 'tank-arena.continuous-last-map';
const RULER_KEY = 'tank-arena.map-editor.ruler.v1';
const BASE_CELL_PX = 32;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 3;
const MAX_CANVAS_PX = 4096;
const MAX_HISTORY = 60;
const SHELL_CHROME = 16;
const MINIMAP_MAX_W = 176;
const MINIMAP_MAX_H = 126;

const MARKER_TOOLS: ReadonlyArray<{ tool: Tool; label: string; color: string; key: string; note: string }> = [
  {
    tool: 'erase',
    label: '选择删除块',
    color: '#7f1d1d',
    key: 'X',
    note: '鼠标指向某段墙或某片地形时，整块图形会高亮；单击左键（或按 Delete）删除这一整个图形对象，而不是擦格子。',
  },
  {
    tool: 'player',
    label: '玩家出生点',
    color: '#38bdf8',
    key: 'P',
    note: '点击任意连续位置放置/移动玩家出生点 P（浮点坐标），放在 E 附近可互换；不能放在河流、岩浆或墙体内。',
  },
  {
    tool: 'enemy',
    label: '敌方出生点',
    color: '#fb7185',
    key: 'E',
    note: '点击任意连续位置放置/移动敌方出生点 E；每张地图的出生点独立保存。',
  },
  {
    tool: 'landmark',
    label: '地标/建筑组框',
    color: '#fbbf24',
    key: 'L',
    note: '按住左键在画布拖出圆角标注框，松开后生成带名称的地标（金框）/建筑组（青框）/战术区域（紫框）标注。',
  },
];

function requireElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`地图调试界面缺少必要元素：${selector}`);
  return element;
}

function collectElements(): EditorElements {
  return {
    canvas: requireElement<HTMLCanvasElement>('#map-canvas'),
    viewport: requireElement<HTMLElement>('#board-viewport'),
    shell: requireElement<HTMLElement>('#canvas-shell'),
    boardSub: requireElement<HTMLElement>('#board-sub'),
    mapDimsHint: requireElement<HTMLElement>('#map-dims-hint'),
    wallThicknessInput: requireElement<HTMLInputElement>('#wall-thickness'),
    wallThicknessVal: requireElement<HTMLElement>('#wall-thickness-val'),
    terrainWidthInput: requireElement<HTMLInputElement>('#terrain-width'),
    terrainWidthVal: requireElement<HTMLElement>('#terrain-width-val'),
    wallCount: requireElement<HTMLElement>('#wall-count'),
    solidWallCount: requireElement<HTMLElement>('#solid-wall-count'),
    playerState: requireElement<HTMLElement>('#player-state'),
    enemyState: requireElement<HTMLElement>('#enemy-state'),
    coordReadout: requireElement<HTMLElement>('#coord-readout'),
    statusLine: requireElement<HTMLElement>('#status-line'),
    statusText: requireElement<HTMLElement>('#status-text'),
    rulerToggle: requireElement<HTMLButtonElement>('#grid-toggle'),
    visionBtn: requireElement<HTMLButtonElement>('#vision-preview'),
    musicAmbientBtn: requireElement<HTMLButtonElement>('#music-ambient'),
    musicOffBtn: requireElement<HTMLButtonElement>('#music-off'),
    undoBtn: requireElement<HTMLButtonElement>('#undo-btn'),
    redoBtn: requireElement<HTMLButtonElement>('#redo-btn'),
    clearBtn: requireElement<HTMLButtonElement>('#clear-btn'),
    sampleBtn: requireElement<HTMLButtonElement>('#sample-btn'),
    exportBtn: requireElement<HTMLButtonElement>('#export-btn'),
    importBtn: requireElement<HTMLButtonElement>('#import-btn'),
    importFile: requireElement<HTMLInputElement>('#import-file'),
    copyLinkBtn: requireElement<HTMLButtonElement>('#copy-link-btn'),
    zoomOutBtn: requireElement<HTMLButtonElement>('#zoom-out'),
    zoomResetBtn: requireElement<HTMLButtonElement>('#zoom-reset'),
    zoomInBtn: requireElement<HTMLButtonElement>('#zoom-in'),
    fitBtn: requireElement<HTMLButtonElement>('#fit-btn'),
    minimapCanvas: requireElement<HTMLCanvasElement>('#minimap-canvas'),
    presetMapList: requireElement<HTMLElement>('#preset-map-list'),
    mapBrief: requireElement<HTMLElement>('#map-brief'),
    mapBriefBadge: requireElement<HTMLElement>('#map-brief-badge'),
    mapBriefDims: requireElement<HTMLElement>('#map-brief-dims'),
    mapBriefTitle: requireElement<HTMLElement>('#map-brief-title'),
    mapBriefTagline: requireElement<HTMLElement>('#map-brief-tagline'),
    mapBriefList: requireElement<HTMLElement>('#map-brief-list'),
    mapBriefRec: requireElement<HTMLElement>('#map-brief-rec'),
    mapBriefVision: requireElement<HTMLElement>('#map-brief-vision'),
    mapFilesNote: requireElement<HTMLElement>('#map-files-note'),
    brushGrid: requireElement<HTMLElement>('#brush-grid'),
    brushDetail: requireElement<HTMLElement>('#brush-detail'),
    landmarkPanel: requireElement<HTMLElement>('#landmark-panel'),
    landmarkNameInput: requireElement<HTMLInputElement>('#landmark-name'),
    landmarkKindSelect: requireElement<HTMLSelectElement>('#landmark-kind'),
    landmarkList: requireElement<HTMLElement>('#landmark-list'),
    legendContent: requireElement<HTMLElement>('#legend-content'),
    paletteTabButtons: Array.from(document.querySelectorAll<HTMLButtonElement>('[data-palette-tab]')),
  };
}

function formatShots(n: number): string {
  return Number.isFinite(n) ? `${n} 发` : '免疫';
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * 连续地图设计与调试控制器
 *
 * 特点：
 * - 使用连续几何（曲线地形、胶囊墙段、圆形掩体、浮点坐标出生点），不以格子为单位绘制或存储；
 * - 每张地图独立：独立 TS 模块（src/maps/<id>.ts）、独立 JSON 文件（maps/<id>.json）、
 *   独立浏览器本地存档（localStorage 按地图 ID 分开键）、独立 URL 参数（?map=<id>）与独立撤销栈。
 */
export class MapEditor {
  private readonly el: EditorElements;
  private map: MapState;
  private tool: Tool = 'wall';
  private wallId = WALL_BRICK;
  private terrainId = 9; // T_GRASS
  private wallThickness = 1.1;
  private terrainBrushWidth = 5;
  private paletteTab: PaletteTab = 'wall';
  private rulerVisible = false;
  private visionPreview = false;
  private readonly music = new MapMusicPlayer({ volume: 0.75 });
  private musicMode: 'off' | 'ambient' = 'off';
  private zoom = 1;
  private spacePressed = false;
  private panState: PanState | null = null;
  private minimapPointerId: number | null = null;
  private undoStack: MapState[] = [];
  private redoStack: MapState[] = [];
  private activePointerId: number | null = null;
  private wallDrawStart: Point | null = null;
  private terrainStroke: Point[] | null = null;
  private landmarkStart: Point | null = null;
  private landmarkDraft: { x: number; y: number; w: number; h: number } | null = null;
  private highlightWallId: string | null = null;
  private highlightTerrainId: string | null = null;
  private hover: Point | null = null;
  private readonly dpr: number;
  private readonly baseCanvas = document.createElement('canvas');
  private baseDirty = true;
  private readonly minimapBase = document.createElement('canvas');
  private minimapDirty = true;

  constructor() {
    this.el = collectElements();
    if (!this.el.canvas.getContext('2d')) {
      throw new Error('当前浏览器不支持 Canvas 2D，无法启动地图调试界面');
    }
    this.dpr = clamp(window.devicePixelRatio || 1, 1, 2);
    try {
      this.rulerVisible = localStorage.getItem(RULER_KEY) === '1';
    } catch {
      this.rulerVisible = false;
    }
    this.map = this.loadInitialMap();

    this.buildPresetCards();
    this.buildLegend();
    this.bindEvents();
    this.syncCanvasSurface();
    this.syncUi();
    this.renderBrushPalette();
    this.renderLandmarkList();

    const meta = getMapMeta(this.map.biome);
    this.setStatus(`已打开独立地图「${meta.name} · ${meta.subtitle}」（连续向量地图，需移动查看全图）`, 'ok');

    const observer = new ResizeObserver(() => this.renderMinimap());
    observer.observe(this.el.viewport);

    this.render();
    requestAnimationFrame(() => {
      this.centerOnMap();
      this.renderMinimap();
    });
  }

  /* ───────────────────────── 初始化与独立地图加载 ───────────────────────── */

  private draftKey(mapId: string): string {
    return `${MAP_DRAFT_KEY_PREFIX}${mapId}`;
  }

  private loadDraftOrBuild(biome: BiomeId): { map: MapState; fromDraft: boolean } {
    try {
      const saved = localStorage.getItem(this.draftKey(biome));
      if (saved) {
        try {
          return { map: parseMapJson(saved), fromDraft: true };
        } catch {
          // 草稿损坏时回退原版设计
        }
      }
    } catch {
      // 存储不可用时直接用原版
    }
    return { map: buildMapByBiome(biome), fromDraft: false };
  }

  private loadInitialMap(): MapState {
    let targetBiome: BiomeId = 'desert';
    try {
      const q = new URLSearchParams(window.location.search).get('map');
      if (q && isBiomePresetId(q)) targetBiome = q;
      else {
        const last = localStorage.getItem(LAST_MAP_KEY);
        if (last && isBiomePresetId(last)) targetBiome = last;
      }
    } catch {
      // 忽略 URL / 存储异常
    }
    return this.loadDraftOrBuild(targetBiome).map;
  }

  private switchToPreset(biome: BiomeId): void {
    if (this.activePointerId !== null) return;
    // 离开前保存当前地图自己的草稿（各图独立存储，互不覆盖）
    this.persistMap();

    const { map, fromDraft } = this.loadDraftOrBuild(biome);
    this.map = map;
    this.undoStack = [];
    this.redoStack = [];
    this.hover = null;
    this.resetStrokes();

    this.updateUrlForMap(map);
    this.syncCanvasSurface();
    this.baseDirty = true;
    this.minimapDirty = true;
    this.syncUi();
    this.renderBrushPalette();
    this.renderLandmarkList();
    this.fitToView();
    this.render();
    this.persistMap();

    const info = getMapMeta(biome);
    this.setStatus(
      `${fromDraft ? '已切换到你的独立草稿' : '已载入原版连续设计'}：「${info.name} · ${info.subtitle}」（独立存档）`,
      'ok',
    );
    // 若音乐正在播放，切图后自动换到新地图的环境曲目（交叉淡入）
    if (this.musicMode !== 'off') {
      void this.music.play(biome).catch(() => {
        this.musicMode = 'off';
        this.syncMusicUi();
      });
    }
  }

  /* ───────────────────────── 当前地图环境音乐 ───────────────────────── */

  private async playMusic(): Promise<void> {
    const style = getMapMusicStyle(this.map.biome);
    if (this.music.isPlaying && this.music.biome === this.map.biome) {
      this.musicMode = 'ambient';
      this.syncMusicUi();
      return;
    }
    this.musicMode = 'ambient';
    this.syncMusicUi();
    try {
      await this.music.play(this.map.biome);
      this.setStatus(`正在播放：${style.name} · 环境《${style.ambientTitle}》（无缝循环）`, 'info');
    } catch (error) {
      this.musicMode = 'off';
      this.syncMusicUi();
      this.setStatus(error instanceof Error ? error.message : '地图音乐加载失败', 'error');
    }
  }

  private stopMusic(): void {
    this.music.stop();
    this.musicMode = 'off';
    this.syncMusicUi();
    this.setStatus('已停止地图音乐', 'info');
  }

  private syncMusicUi(): void {
    this.el.musicAmbientBtn.setAttribute('aria-pressed', String(this.musicMode === 'ambient'));
    this.el.musicOffBtn.setAttribute('aria-pressed', String(this.musicMode === 'off'));
  }

  private updateUrlForMap(map: MapState): void {
    try {
      if (isBiomePresetId(map.id)) {
        const url = new URL(window.location.href);
        url.searchParams.set('map', map.id);
        window.history.replaceState(null, '', url.toString());
      }
    } catch {
      // file:// 或受限环境忽略 URL 改写
    }
  }

  private resetStrokes(): void {
    this.wallDrawStart = null;
    this.terrainStroke = null;
    this.landmarkStart = null;
    this.landmarkDraft = null;
    this.activePointerId = null;
  }

  private buildPresetCards(): void {
    this.el.presetMapList.innerHTML = '';
    for (const preset of MAP_CATALOG) {
      const palette = getBiomePalette(preset.biome);
      const sample = preset.build();
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-map-btn';
      btn.dataset.presetBiome = preset.biome;
      btn.style.setProperty('--pm-accent', palette.accentColor);
      btn.title = `${preset.tagline}\n独立模块：${MAP_MODULE_FILES[preset.biome]}\n独立 JSON：maps/${preset.biome}.json`;
      const swatches = palette.swatches.map((c) => `<span style="background:${c}"></span>`).join('');
      btn.innerHTML = `
        <div class="preset-map-swatches">${swatches}</div>
        <span class="preset-map-name">${escapeHtml(preset.name)}</span>
        <span class="preset-map-sub">${escapeHtml(preset.subtitle)} · ${sample.width}×${sample.height}</span>
      `;
      btn.addEventListener('click', () => this.switchToPreset(preset.biome));
      btn.addEventListener('pointerup', () => btn.blur());
      this.el.presetMapList.append(btn);
    }
  }

  private buildLegend(): void {
    const parts: string[] = [];
    parts.push('<div class="legend-group-title">墙体（连续墙段/圆石：亮虚中线 = 可摧毁，实心高光 = 不可摧毁）</div>');
    for (const w of WALL_SPECS) {
      const cls = w.destructible ? 'is-dashed' : 'is-solid';
      const tag = w.destructible ? '可摧毁' : '不可摧毁';
      parts.push(
        `<div class="legend-row"><i class="legend-color ${cls}" style="background:${w.color}"></i><span class="legend-row-name">${escapeHtml(w.name)}</span><span class="legend-row-desc">${tag} · 挡车/视线/弹</span></div>`,
      );
    }
    parts.push('<div class="legend-group-title">地形（平滑连续区域，功能色跨地图统一）</div>');
    for (const t of TERRAIN_SPECS) {
      const shortRule = t.lethalToTank
        ? '驶入即毁 · 不挡弹'
        : t.screenVisionMultiplier < 1
          ? `屏幕视野 ×${t.screenVisionMultiplier} · 减速`
          : t.visionMode === 'conceal'
            ? '藏内隐身 · 不挡弹'
            : t.visionMode === 'block'
              ? '遮挡视线 · 子弹可穿'
              : t.gripMultiplier < 0.6
                ? '低抓地打滑 · 不挡弹'
                : `速度 ×${t.speedMultiplier}`;
      parts.push(
        `<div class="legend-row"><i class="legend-color" style="background:${t.color}"></i><span class="legend-row-name">${escapeHtml(t.name)}</span><span class="legend-row-desc">${escapeHtml(shortRule)}</span></div>`,
      );
    }
    parts.push('<div class="legend-group-title">标注框与出生点</div>');
    parts.push('<div class="legend-row"><i class="legend-color" style="background:#fbbf24"></i><span class="legend-row-name">金色圆角框</span><span class="legend-row-desc">地标 · 青框建筑组 · 紫框区域</span></div>');
    parts.push('<div class="legend-row"><i class="legend-color" style="background:#38bdf8"></i><span class="legend-row-name">P 圆 / E 菱形</span><span class="legend-row-desc">蓝圆玩家出生点 · 玫红菱形敌方</span></div>');
    this.el.legendContent.innerHTML = parts.join('');
  }

  private bindEvents(): void {
    const el = this.el;

    for (const button of el.paletteTabButtons) {
      button.addEventListener('click', () => {
        const tab = button.dataset.paletteTab;
        if (tab === 'wall' || tab === 'terrain' || tab === 'marker') this.setPaletteTab(tab);
      });
    }

    for (const button of document.querySelectorAll<HTMLButtonElement>('button')) {
      button.addEventListener('pointerup', () => button.blur());
    }

    el.wallThicknessInput.addEventListener('input', () => {
      this.wallThickness = Number(el.wallThicknessInput.value);
      el.wallThicknessVal.textContent = `${this.wallThickness.toFixed(1)} 格`;
      this.render();
    });
    el.terrainWidthInput.addEventListener('input', () => {
      this.terrainBrushWidth = Number(el.terrainWidthInput.value);
      el.terrainWidthVal.textContent = `${this.terrainBrushWidth.toFixed(1)} 格`;
      this.render();
    });

    el.rulerToggle.addEventListener('click', () => this.toggleRuler());
    el.visionBtn.addEventListener('click', () => this.toggleVisionPreview());
    el.musicAmbientBtn.addEventListener('click', () => {
      void this.playMusic();
    });
    el.musicOffBtn.addEventListener('click', () => this.stopMusic());
    el.undoBtn.addEventListener('click', () => this.undo());
    el.redoBtn.addEventListener('click', () => this.redo());
    el.clearBtn.addEventListener('click', () => this.clearWalls());
    el.sampleBtn.addEventListener('click', () => this.resetCurrentToOriginal());
    el.exportBtn.addEventListener('click', () => this.exportMap());
    el.importBtn.addEventListener('click', () => el.importFile.click());
    el.importFile.addEventListener('change', () => {
      void this.handleImportFile();
    });
    el.copyLinkBtn.addEventListener('click', () => {
      void this.copyMapLink();
    });

    el.zoomOutBtn.addEventListener('click', () => this.setZoom(this.zoom / 1.25));
    el.zoomInBtn.addEventListener('click', () => this.setZoom(this.zoom * 1.25));
    el.zoomResetBtn.addEventListener('click', () => this.setZoom(1));
    el.fitBtn.addEventListener('click', () => this.fitToView());

    el.landmarkNameInput.addEventListener('input', () => {
      if (this.landmarkDraft) this.render();
    });

    el.viewport.addEventListener('scroll', () => this.render(), { passive: true });
    el.viewport.addEventListener('wheel', (event) => this.onWheel(event), { passive: false });

    const canvas = el.canvas;
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    canvas.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    canvas.addEventListener('pointermove', (event) => this.onPointerMove(event));
    canvas.addEventListener('pointerup', (event) => this.onPointerUp(event));
    canvas.addEventListener('pointercancel', (event) => this.onPointerCancel(event));
    canvas.addEventListener('lostpointercapture', (event) => {
      if (this.activePointerId === event.pointerId) this.finishStroke();
      if (this.panState?.pointerId === event.pointerId) this.finishPan(event.pointerId);
    });
    canvas.addEventListener('pointerleave', () => {
      if (this.activePointerId !== null || this.panState !== null) return;
      this.hover = null;
      this.highlightWallId = null;
      this.highlightTerrainId = null;
      this.updateReadout();
      this.render();
    });

    const minimap = el.minimapCanvas;
    minimap.addEventListener('contextmenu', (event) => event.preventDefault());
    minimap.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || this.minimapPointerId !== null) return;
      event.preventDefault();
      this.minimapPointerId = event.pointerId;
      try {
        minimap.setPointerCapture(event.pointerId);
      } catch {
        // 忽略
      }
      this.jumpFromMinimap(event);
    });
    minimap.addEventListener('pointermove', (event) => {
      if (this.minimapPointerId === event.pointerId) this.jumpFromMinimap(event);
    });
    const endMinimapPointer = (event: PointerEvent): void => {
      if (this.minimapPointerId !== event.pointerId) return;
      this.minimapPointerId = null;
      try {
        if (minimap.hasPointerCapture(event.pointerId)) minimap.releasePointerCapture(event.pointerId);
      } catch {
        // 忽略
      }
    };
    minimap.addEventListener('pointerup', endMinimapPointer);
    minimap.addEventListener('pointercancel', endMinimapPointer);
    minimap.addEventListener('lostpointercapture', endMinimapPointer);

    window.addEventListener('keydown', (event) => this.onKeyDown(event));
    window.addEventListener('keyup', (event) => this.onKeyUp(event));
    window.addEventListener('blur', () => {
      this.spacePressed = false;
      if (this.activePointerId !== null) this.finishStroke();
      if (this.panState !== null) this.finishPan();
      this.syncCursor();
    });
    window.addEventListener('beforeunload', () => {
      this.persistMap();
      this.music.stop(0.02);
    });
  }

  /* ───────────────────────── 笔刷面板 ───────────────────────── */

  private setPaletteTab(tab: PaletteTab): void {
    this.paletteTab = tab;
    for (const btn of this.el.paletteTabButtons) {
      btn.setAttribute('aria-selected', String(btn.dataset.paletteTab === tab));
    }
    if (tab === 'wall') this.tool = 'wall';
    else if (tab === 'terrain') this.tool = 'terrain';
    else if (!['erase', 'player', 'enemy', 'landmark'].includes(this.tool)) this.tool = 'erase';
    this.renderBrushPalette();
    this.syncCursor();
    this.render();
  }

  private selectBrushForTool(tool: Tool): void {
    this.tool = tool;
    this.paletteTab = tool === 'wall' ? 'wall' : tool === 'terrain' ? 'terrain' : 'marker';
    for (const btn of this.el.paletteTabButtons) {
      btn.setAttribute('aria-selected', String(btn.dataset.paletteTab === this.paletteTab));
    }
    this.renderBrushPalette();
    this.syncCursor();
    this.render();
  }

  private renderBrushPalette(): void {
    const grid = this.el.brushGrid;
    grid.innerHTML = '';
    const biome = this.map.biome;

    const makeBtn = (
      label: string,
      tagText: string,
      tagClass: string,
      swatchColor: string,
      swatchAccent: string,
      swatchClass: string,
      pressed: boolean,
      hotkeyHint: string,
      onClick: () => void,
    ): void => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'brush-btn';
      btn.setAttribute('aria-pressed', String(pressed));
      btn.style.setProperty('--sw-color', swatchColor);
      btn.style.setProperty('--sw-accent', swatchAccent);
      btn.title = `${hotkeyHint ? `[${hotkeyHint}] ` : ''}${label}`;
      btn.innerHTML = `
        <i class="brush-swatch ${swatchClass}" aria-hidden="true"></i>
        <span class="brush-label">${escapeHtml(label)}</span>
        <span class="brush-tag ${tagClass}">${escapeHtml(tagText)}</span>
      `;
      btn.addEventListener('click', () => {
        onClick();
        btn.blur();
      });
      grid.append(btn);
    };

    if (this.paletteTab === 'wall') {
      WALL_SPECS.forEach((spec, index) => {
        makeBtn(
          spec.name,
          spec.destructible ? '可拆' : '不灭',
          spec.destructible ? 'tag-break' : 'tag-solid',
          spec.color,
          spec.accentColor,
          spec.destructible ? 'is-destructible' : 'is-indestructible',
          this.tool === 'wall' && this.wallId === spec.id,
          index < 9 ? String(index + 1) : '',
          () => {
            this.wallId = spec.id;
            this.tool = 'wall';
            this.renderBrushPalette();
            this.syncCursor();
            this.setStatus(`当前墙材质：${spec.name}（${spec.destructible ? '可摧毁' : '不可摧毁'}）· 拖拽画连续墙段、单击放圆墩`, 'info');
            this.render();
          },
        );
      });
    } else if (this.paletteTab === 'terrain') {
      TERRAIN_SPECS.forEach((spec, index) => {
        let tagText = '地面';
        let tagClass = '';
        if (spec.lethalToTank) {
          tagText = '致命';
          tagClass = 'tag-lethal';
        } else if (spec.screenVisionMultiplier < 1) {
          tagText = '视野↓';
          tagClass = 'tag-vision';
        } else if (spec.visionMode === 'block') {
          tagText = '遮挡';
          tagClass = 'tag-hide';
        } else if (spec.visionMode === 'conceal') {
          tagText = '隐蔽';
          tagClass = 'tag-hide';
        } else if (spec.speedMultiplier < 0.9) {
          tagText = '减速';
        } else if (spec.speedMultiplier > 1) {
          tagText = '加速';
        }
        makeBtn(
          getTerrainLabel(biome, spec.id),
          tagText,
          tagClass,
          spec.color,
          spec.accentColor,
          'is-terrain',
          this.tool === 'terrain' && this.terrainId === spec.id,
          index < 9 ? String(index + 1) : '',
          () => {
            this.terrainId = spec.id;
            this.tool = 'terrain';
            this.renderBrushPalette();
            this.syncCursor();
            this.setStatus(`当前地形笔刷：${getTerrainLabel(biome, spec.id)} · 按住拖动刷连续地形带`, 'info');
            this.render();
          },
        );
      });
    } else {
      MARKER_TOOLS.forEach((item, index) => {
        makeBtn(
          item.label,
          item.key,
          'tag-vision',
          item.color,
          '#ffffff',
          'is-terrain',
          this.tool === item.tool,
          String(index + 1),
          () => {
            this.tool = item.tool;
            this.renderBrushPalette();
            this.syncCursor();
            this.setStatus(`当前工具：${item.label}`, 'info');
            this.render();
          },
        );
      });
    }

    this.el.landmarkPanel.hidden = !(this.paletteTab === 'marker' && this.tool === 'landmark');
    this.renderBrushDetail();
  }

  private renderBrushDetail(): void {
    const el = this.el.brushDetail;
    if (this.tool === 'wall') {
      const spec = getWallSpec(this.wallId) ?? WALL_SPECS[0];
      const alias = getWallLabel(this.map.biome, spec.id);
      const aliasText = alias !== spec.name ? `<div style="color:#7dd3fc;margin-bottom:3px">本图称谓：${escapeHtml(alias)}</div>` : '';
      el.innerHTML = `
        <div class="brush-detail-title"><span>${escapeHtml(spec.name)}</span><span style="font-size:10px;color:${spec.destructible ? '#fdba74' : '#94a3b8'}">${spec.destructible ? '可摧毁' : '不可摧毁'}</span></div>
        ${aliasText}
        <div>${escapeHtml(spec.summary)}</div>
        <div style="margin-top:5px;color:#cbd5e1">用法：<b>按住拖动</b>画任意角度的连续墙段；<b>单击</b>放半径等于厚度的圆形墩。门宽建议 ≥ 2.8 格。</div>
        <div class="brush-stat-row">
          <div class="brush-stat-cell ${spec.shotsToBreak.machineGun > 10 ? 'is-immune' : ''}"><small>机枪</small><b>${formatShots(spec.shotsToBreak.machineGun)}</b></div>
          <div class="brush-stat-cell ${spec.shotsToBreak.lightCannon > 10 ? 'is-immune' : ''}"><small>轻炮</small><b>${formatShots(spec.shotsToBreak.lightCannon)}</b></div>
          <div class="brush-stat-cell ${!Number.isFinite(spec.shotsToBreak.standardCannon) ? 'is-immune' : spec.shotsToBreak.standardCannon >= 10 ? 'is-hard' : ''}"><small>标准炮</small><b>${formatShots(spec.shotsToBreak.standardCannon)}</b></div>
          <div class="brush-stat-cell ${!Number.isFinite(spec.shotsToBreak.heavyCannon) ? 'is-immune' : ''}"><small>重炮</small><b>${formatShots(spec.shotsToBreak.heavyCannon)}</b></div>
        </div>
      `;
      return;
    }

    if (this.tool === 'terrain') {
      const spec = getTerrainSpec(this.terrainId);
      const label = getTerrainLabel(this.map.biome, spec.id);
      const visionText =
        spec.screenVisionMultiplier < 1
          ? `屏幕视野半径 ×${spec.screenVisionMultiplier}`
          : spec.visionMode === 'conceal'
            ? '隐蔽内部单位'
            : spec.visionMode === 'block'
              ? '遮挡视线穿过'
              : '不改变屏幕视野';
      const speedText = spec.lethalToTank
        ? '坦克驶入即毁'
        : `履带 ×${spec.speedMultiplier} · 轮式再乘 ×${spec.wheeledSpeedMultiplier}`;
      el.innerHTML = `
        <div class="brush-detail-title"><span>${escapeHtml(label)}</span><span style="font-size:10px;color:${spec.lethalToTank ? '#fca5a5' : '#7dd3fc'}">连续地形</span></div>
        <div>${escapeHtml(spec.summary)}</div>
        <div style="margin-top:4px;color:#cbd5e1">机动：${escapeHtml(speedText)} · 视野：${escapeHtml(visionText)} · 不挡炮弹</div>
        <div style="margin-top:3px;color:#cbd5e1">用法：按住拖动刷出平滑连续曲线带（带宽见上方滑条），单击放平滑圆形地形块。</div>
      `;
      return;
    }

    const marker = MARKER_TOOLS.find((m) => m.tool === this.tool);
    el.innerHTML = marker
      ? `<div class="brush-detail-title"><span>${escapeHtml(marker.label)}</span><span style="font-size:10px;color:#7dd3fc">快捷键 ${marker.key}</span></div><div>${escapeHtml(marker.note)}</div>`
      : '';
  }

  private syncMapBrief(): void {
    const palette = getBiomePalette(this.map.biome);
    const info = getMapMeta(this.map.biome);
    this.el.mapBrief.style.setProperty('--brief-accent', palette.accentColor);
    this.el.mapBriefBadge.textContent = `${palette.name}主题`;
    this.el.mapBriefBadge.style.background = withAlpha(palette.accentColor, 0.16);
    this.el.mapBriefBadge.style.color = palette.neonGlow ? '#7dd3fc' : palette.accentColor;
    this.el.mapBriefDims.textContent = `${this.map.width} × ${this.map.height} 格 · 视野 ${this.map.baseVisionRadius} 格`;
    this.el.mapBriefTitle.textContent = this.map.name || `${info.name} · ${info.subtitle}`;
    this.el.mapBriefTagline.textContent = info.tagline;
    this.el.mapBriefList.innerHTML = info.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('');
    this.el.mapBriefRec.textContent = `推荐搭配：${info.recommended}`;
    this.el.mapBriefVision.textContent = `屏幕视野：${palette.visionNote}`;
    this.el.mapFilesNote.textContent = isBiomePresetId(this.map.id)
      ? `独立文件：src/maps/${this.map.id}.ts · maps/${this.map.id}.json · 独立存档键 #${this.map.id}`
      : `导入的自定义地图（存档键 #${this.map.id}）`;
  }

  private renderLandmarkList(): void {
    const list = this.el.landmarkList;
    list.innerHTML = '';
    for (const lm of [...this.map.landmarks].reverse()) {
      const row = document.createElement('div');
      row.className = 'landmark-item';
      const color =
        lm.color ?? (lm.kind === 'landmark' ? '#fbbf24' : lm.kind === 'building-group' ? '#38bdf8' : '#a78bfa');
      row.innerHTML = `
        <i class="landmark-item-dot" style="background:${color}"></i>
        <span class="landmark-item-name">${escapeHtml(lm.name)} (${lm.w.toFixed(0)}×${lm.h.toFixed(0)})</span>
        <button type="button" class="landmark-del" title="删除该标注" aria-label="删除标注">×</button>
      `;
      row.querySelector<HTMLButtonElement>('.landmark-del')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const next = cloneMap(this.map);
        next.landmarks = next.landmarks.filter((item) => item.id !== lm.id);
        this.commitMap(next, `已删除标注「${lm.name}」`, 'info');
      });
      list.append(row);
    }
  }

  /* ───────────────────────── 画布与视图缩放 ───────────────────────── */

  private cellCssPx(): number {
    return BASE_CELL_PX * this.zoom;
  }

  private syncCanvasSurface(): void {
    const { width: worldW, height: worldH } = this.map;
    const cssWidth = Math.max(1, Math.round(worldW * BASE_CELL_PX * this.zoom));
    const cssHeight = Math.max(1, Math.round(worldH * BASE_CELL_PX * this.zoom));
    const backingScale = Math.min(this.dpr, MAX_CANVAS_PX / cssWidth, MAX_CANVAS_PX / cssHeight);
    const width = Math.max(1, Math.round(cssWidth * backingScale));
    const height = Math.max(1, Math.round(cssHeight * backingScale));

    if (this.el.canvas.width !== width) this.el.canvas.width = width;
    if (this.el.canvas.height !== height) this.el.canvas.height = height;
    this.el.canvas.style.width = `${cssWidth}px`;
    this.el.canvas.style.height = `${cssHeight}px`;
    this.el.shell.style.width = `${cssWidth + SHELL_CHROME}px`;
    this.el.shell.style.height = `${cssHeight + SHELL_CHROME}px`;
    this.el.canvas.setAttribute('aria-label', `连续地图画布，世界尺寸 ${worldW} × ${worldH} 格`);

    const miniScale = Math.min(MINIMAP_MAX_W / worldW, MINIMAP_MAX_H / worldH);
    const miniW = Math.max(24, Math.round(worldW * miniScale));
    const miniH = Math.max(24, Math.round(worldH * miniScale));
    const miniBW = Math.round(miniW * this.dpr);
    const miniBH = Math.round(miniH * this.dpr);
    if (this.el.minimapCanvas.width !== miniBW) this.el.minimapCanvas.width = miniBW;
    if (this.el.minimapCanvas.height !== miniBH) this.el.minimapCanvas.height = miniBH;
    this.el.minimapCanvas.style.width = `${miniW}px`;
    this.el.minimapCanvas.style.height = `${miniH}px`;

    this.baseDirty = true;
    this.minimapDirty = true;
  }

  private centerOnMap(): void {
    const vp = this.el.viewport;
    vp.scrollLeft = Math.max(0, (vp.scrollWidth - vp.clientWidth) / 2);
    vp.scrollTop = Math.max(0, (vp.scrollHeight - vp.clientHeight) / 2);
  }

  private resetScrollIfFits(): void {
    const vp = this.el.viewport;
    if (vp.scrollWidth <= vp.clientWidth) vp.scrollLeft = 0;
    if (vp.scrollHeight <= vp.clientHeight) vp.scrollTop = 0;
  }

  private setZoom(nextZoom: number, clientX?: number, clientY?: number): void {
    const clamped = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(clamped - this.zoom) < 0.0001) return;

    const vp = this.el.viewport;
    const vRect = vp.getBoundingClientRect();
    const cRect = this.el.canvas.getBoundingClientRect();
    const ax = clientX ?? vRect.left + vp.clientWidth / 2;
    const ay = clientY ?? vRect.top + vp.clientHeight / 2;
    const relX = cRect.width > 0 ? (ax - cRect.left) / cRect.width : 0.5;
    const relY = cRect.height > 0 ? (ay - cRect.top) / cRect.height : 0.5;

    this.zoom = clamped;
    this.syncCanvasSurface();
    this.resetScrollIfFits();

    const newRect = this.el.canvas.getBoundingClientRect();
    vp.scrollLeft += newRect.left - ax + relX * newRect.width;
    vp.scrollTop += newRect.top - ay + relY * newRect.height;

    this.syncZoomUi();
    this.render();
  }

  private fitToView(): void {
    const vp = this.el.viewport;
    const availW = Math.max(80, vp.clientWidth - 72);
    const availH = Math.max(80, vp.clientHeight - 72);
    const fit = Math.min(availW / (this.map.width * BASE_CELL_PX), availH / (this.map.height * BASE_CELL_PX)) || 1;
    this.zoom = clamp(fit, MIN_ZOOM, MAX_ZOOM);
    this.syncCanvasSurface();
    this.syncUi();
    this.centerOnMap();
    this.render();
  }

  private onWheel(event: WheelEvent): void {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
    this.setZoom(this.zoom * factor, event.clientX, event.clientY);
  }

  /* ───────────────────────── 同步与渲染 ───────────────────────── */

  private syncUi(): void {
    const el = this.el;
    el.boardSub.textContent = `${this.map.name} · ${this.map.width} × ${this.map.height} 格（连续）`;
    el.mapDimsHint.textContent = `世界宽 ${this.map.width} 格 × 高 ${this.map.height} 格 · 连续向量边界与墙体`;
    el.wallThicknessVal.textContent = `${this.wallThickness.toFixed(1)} 格`;
    el.terrainWidthVal.textContent = `${this.terrainBrushWidth.toFixed(1)} 格`;

    for (const btn of Array.from(el.presetMapList.querySelectorAll<HTMLButtonElement>('[data-preset-biome]'))) {
      btn.setAttribute('aria-pressed', String(btn.dataset.presetBiome === this.map.biome && this.map.id === this.map.biome));
    }

    el.rulerToggle.setAttribute('aria-pressed', String(this.rulerVisible));
    el.visionBtn.setAttribute('aria-pressed', String(this.visionPreview));
    this.syncMusicUi();
    this.syncZoomUi();
    this.syncCursor();
    this.syncStats();
    this.syncHistoryUi();
    this.updateReadout();
    this.syncMapBrief();
  }

  private syncZoomUi(): void {
    this.el.zoomResetBtn.textContent = `${Math.round(this.zoom * 100)}%`;
    this.el.zoomOutBtn.disabled = this.zoom <= MIN_ZOOM + 0.001;
    this.el.zoomInBtn.disabled = this.zoom >= MAX_ZOOM - 0.001;
  }

  private syncCursor(): void {
    if (this.panState) this.el.canvas.style.cursor = 'grabbing';
    else if (this.spacePressed) this.el.canvas.style.cursor = 'grab';
    else if (this.tool === 'player' || this.tool === 'enemy') this.el.canvas.style.cursor = 'copy';
    else this.el.canvas.style.cursor = 'crosshair';
    this.el.viewport.classList.toggle('is-panning', this.panState !== null);
  }

  private syncStats(): void {
    const b = countWallBreakdown(this.map);
    this.el.wallCount.textContent = String(b.destructible);
    this.el.solidWallCount.textContent = String(b.indestructible);
    this.el.wallCount.title = `可摧毁墙段/掩体 ${b.destructible} 处；不可摧毁 ${b.indestructible} 处`;

    const setSpawn = (node: HTMLElement, ok: boolean): void => {
      node.textContent = ok ? '已放置' : '未放置';
      node.classList.toggle('is-missing', !ok);
    };
    setSpawn(this.el.playerState, this.map.player !== null);
    setSpawn(this.el.enemyState, this.map.enemy !== null);
  }

  private syncHistoryUi(): void {
    this.el.undoBtn.disabled = this.undoStack.length === 0;
    this.el.redoBtn.disabled = this.redoStack.length === 0;
  }

  private updateReadout(): void {
    if (!this.hover) {
      this.el.coordReadout.textContent = 'X -- · Y --';
      return;
    }
    const tLabel = getTerrainLabel(this.map.biome, getTerrainAtPoint(this.map, this.hover.x, this.hover.y));
    this.el.coordReadout.textContent = `X ${this.hover.x.toFixed(1)} · Y ${this.hover.y.toFixed(1)} · ${tLabel}`;
  }

  private setStatus(text: string, tone: StatusTone = 'info'): void {
    this.el.statusLine.dataset.tone = tone;
    this.el.statusText.textContent = text;
  }

  private render(): void {
    this.ensureBaseLayer();
    const canvas = this.el.canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(this.baseCanvas, 0, 0);

    const cellCssPx = this.cellCssPx();
    const cRect = canvas.getBoundingClientRect();
    const vRect = this.el.viewport.getBoundingClientRect();
    const visible = {
      x0: clamp((vRect.left - cRect.left) / Math.max(1, cellCssPx), 0, this.map.width),
      y0: clamp((vRect.top - cRect.top) / Math.max(1, cellCssPx), 0, this.map.height),
      x1: clamp((vRect.right - cRect.left) / Math.max(1, cellCssPx), 0, this.map.width),
      y1: clamp((vRect.bottom - cRect.top) / Math.max(1, cellCssPx), 0, this.map.height),
    };
    renderLandmarkLabels(ctx, this.map, cellCssPx, visible);

    if (!this.panState && !this.spacePressed) {
      renderHoverPreview(ctx, {
        map: this.map,
        tool: this.tool,
        wallId: this.wallId,
        terrainId: this.terrainId,
        wallThickness: this.wallThickness,
        terrainBrushWidth: this.terrainBrushWidth,
        rulerVisible: this.rulerVisible,
        hover: this.hover,
        cellCssPx,
        wallDrawStart: this.wallDrawStart,
        terrainStroke: this.terrainStroke,
        landmarkDraft: this.landmarkDraft,
        landmarkDraftName: this.el.landmarkNameInput.value.trim(),
        highlightWallId: this.highlightWallId,
        highlightTerrainId: this.highlightTerrainId,
      });
    }

    if (this.visionPreview) {
      renderVisionOverlay(ctx, this.map, this.hover ?? this.map.player, cellCssPx);
    }

    this.renderMinimap();
  }

  private ensureBaseLayer(): void {
    const { width, height } = this.el.canvas;
    if (this.baseCanvas.width !== width) this.baseCanvas.width = width;
    if (this.baseCanvas.height !== height) this.baseCanvas.height = height;
    if (!this.baseDirty) return;

    const bctx = this.baseCanvas.getContext('2d');
    if (!bctx) return;
    renderMapBase(bctx, this.map, this.rulerVisible, this.cellCssPx());
    this.baseDirty = false;
    this.minimapDirty = true;
  }

  private renderMinimap(): void {
    const canvas = this.el.minimapCanvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { width: worldW, height: worldH } = this.map;
    if (
      this.minimapDirty ||
      this.minimapBase.width !== canvas.width ||
      this.minimapBase.height !== canvas.height
    ) {
      if (this.minimapBase.width !== canvas.width) this.minimapBase.width = canvas.width;
      if (this.minimapBase.height !== canvas.height) this.minimapBase.height = canvas.height;
      const bctx = this.minimapBase.getContext('2d');
      if (bctx) {
        const miniCellCss = canvas.clientWidth > 0 ? canvas.clientWidth / worldW : 1;
        renderMapBase(bctx, this.map, false, miniCellCss);
      }
      this.minimapDirty = false;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(this.minimapBase, 0, 0);

    // 视野框
    const vp = this.el.viewport;
    const vRect = vp.getBoundingClientRect();
    const cRect = this.el.canvas.getBoundingClientRect();
    if (cRect.width > 0 && cRect.height > 0 && vRect.width > 0) {
      const scaleX = canvas.width / worldW;
      const scaleY = canvas.height / worldH;
      const wx0 = clamp((vRect.left - cRect.left) / (cRect.width / worldW), 0, worldW);
      const wy0 = clamp((vRect.top - cRect.top) / (cRect.height / worldH), 0, worldH);
      const wx1 = clamp((vRect.right - cRect.left) / (cRect.width / worldW), 0, worldW);
      const wy1 = clamp((vRect.bottom - cRect.top) / (cRect.height / worldH), 0, worldH);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.95)';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(wx0 * scaleX, wy0 * scaleY, (wx1 - wx0) * scaleX, (wy1 - wy0) * scaleY);
    }
  }

  private jumpFromMinimap(event: PointerEvent): void {
    const mRect = this.el.minimapCanvas.getBoundingClientRect();
    if (mRect.width <= 0 || mRect.height <= 0) return;
    const rx = clamp((event.clientX - mRect.left) / mRect.width, 0, 1);
    const ry = clamp((event.clientY - mRect.top) / mRect.height, 0, 1);

    const vp = this.el.viewport;
    const vRect = vp.getBoundingClientRect();
    const cRect = this.el.canvas.getBoundingClientRect();
    const canvasLeftInContent = vp.scrollLeft + (cRect.left - vRect.left);
    const canvasTopInContent = vp.scrollTop + (cRect.top - vRect.top);

    vp.scrollLeft = canvasLeftInContent + rx * cRect.width - vp.clientWidth / 2;
    vp.scrollTop = canvasTopInContent + ry * cRect.height - vp.clientHeight / 2;
  }

  /* ───────────────────────── 地图操作与持久化 ───────────────────────── */

  private clearWalls(): void {
    if (this.activePointerId !== null) return;
    if (this.map.walls.length === 0) {
      this.setStatus('当前地图没有可清除的墙段或掩体', 'warn');
      return;
    }
    const next = cloneMap(this.map);
    next.walls = [];
    this.commitMap(next, '已清空全部墙体与掩体（连续地形保留不变）');
  }

  private resetCurrentToOriginal(): void {
    if (this.activePointerId !== null) return;
    const fresh = buildMapByBiome(this.map.biome);
    // 保留自定义导入的 id，避免与原地图草稿混淆；若是 7 张预设之一则恢复其原版 id
    const next: MapState = {
      ...fresh,
      id: this.map.id,
      name: this.map.name,
    };
    this.commitMap(next, '已恢复当前地图的原版连续设计（可撤销）');
    this.centerOnMap();
  }

  private toggleRuler(): void {
    this.rulerVisible = !this.rulerVisible;
    this.baseDirty = true;
    try {
      localStorage.setItem(RULER_KEY, this.rulerVisible ? '1' : '0');
    } catch {
      // 忽略
    }
    this.syncUi();
    this.setStatus(this.rulerVisible ? '10 格标尺参考线已显示（非绘制网格）' : '标尺参考线已隐藏', 'info');
    this.render();
  }

  private toggleVisionPreview(): void {
    this.visionPreview = !this.visionPreview;
    this.el.visionBtn.setAttribute('aria-pressed', String(this.visionPreview));
    this.setStatus(
      this.visionPreview
        ? '模拟视野已开启：移动鼠标查看屏幕视野圈（深雪缩圈并起白雾，树林/灌木/墙产生弧形阴影）'
        : '模拟视野已关闭',
      'info',
    );
    this.render();
  }

  private exportMap(): void {
    try {
      const blob = new Blob([serializeMap(this.map)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${this.map.id}.json`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.setStatus(`已导出连续地图 JSON（version 3）：${this.map.id}.json`, 'ok');
    } catch {
      this.setStatus('导出失败：浏览器未能创建下载文件', 'error');
    }
  }

  private async copyMapLink(): Promise<void> {
    const url = new URL(window.location.href);
    if (isBiomePresetId(this.map.id)) url.searchParams.set('map', this.map.id);
    const link = url.toString();
    try {
      await navigator.clipboard.writeText(link);
      this.setStatus(`已复制这张地图的独立链接：${link}`, 'ok');
    } catch {
      this.setStatus(`这张地图的独立链接：${link}`, 'info');
    }
  }

  private async handleImportFile(): Promise<void> {
    const input = this.el.importFile;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const next = parseMapJson(text);
      next.id = makeId('imported');
      this.commitMap(next, `已导入连续地图 ${file.name}（${next.width} × ${next.height} 格）`, 'ok');
      this.centerOnMap();
    } catch (error) {
      this.setStatus(`导入失败：${error instanceof Error ? error.message : '未知错误'}`, 'error');
    } finally {
      input.value = '';
    }
  }

  private persistMap(): void {
    try {
      localStorage.setItem(this.draftKey(this.map.id), serializeMap(this.map));
      localStorage.setItem(LAST_MAP_KEY, this.map.id);
    } catch {
      // 存储配额异常时忽略，当前会话仍可正常编辑
    }
  }

  /* ───────────────────────── 键盘 ───────────────────────── */

  private onKeyDown(event: KeyboardEvent): void {
    const target = event.target;
    if (target instanceof HTMLElement) {
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
    }

    if (event.code === 'Space' || event.key === ' ') {
      if (target instanceof HTMLButtonElement) return;
      event.preventDefault();
      if (!event.repeat && !this.spacePressed) {
        this.spacePressed = true;
        if (this.activePointerId !== null) this.finishStroke();
        this.syncCursor();
        this.render();
      }
      return;
    }

    if (event.repeat && !event.key.startsWith('Arrow')) return;

    const key = event.key.toLowerCase();
    const modifier = event.ctrlKey || event.metaKey;

    if (modifier && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (modifier && key === 'y') {
      event.preventDefault();
      this.redo();
      return;
    }
    if (modifier || event.altKey) return;

    const vp = this.el.viewport;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      vp.scrollBy({ left: -160 });
      return;
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      vp.scrollBy({ left: 160 });
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      vp.scrollBy({ top: -160 });
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      vp.scrollBy({ top: 160 });
      return;
    }

    if (key >= '1' && key <= '9') {
      event.preventDefault();
      this.selectBrushByNumber(Number(key) - 1);
      return;
    }
    if (key === 'g') {
      event.preventDefault();
      this.toggleRuler();
      return;
    }
    if (key === 'v') {
      event.preventDefault();
      this.toggleVisionPreview();
      return;
    }
    if (key === 'x') {
      event.preventDefault();
      this.selectBrushForTool('erase');
      return;
    }
    if (key === 'p') {
      event.preventDefault();
      this.selectBrushForTool('player');
      return;
    }
    if (key === 'e') {
      event.preventDefault();
      this.selectBrushForTool('enemy');
      return;
    }
    if (key === 'l') {
      event.preventDefault();
      this.selectBrushForTool('landmark');
      return;
    }
    if (key === 'delete' || key === 'backspace') {
      if (this.tool === 'erase' && (this.highlightWallId || this.highlightTerrainId)) {
        event.preventDefault();
        this.eraseHighlightedShape();
      }
      return;
    }
    if (key === '[' || key === ']') {
      event.preventDefault();
      const order: PaletteTab[] = ['wall', 'terrain', 'marker'];
      const idx = order.indexOf(this.paletteTab);
      const next = key === ']' ? (idx + 1) % order.length : (idx + 2) % order.length;
      this.setPaletteTab(order[next]);
      return;
    }
    if (key === 'f') {
      event.preventDefault();
      this.fitToView();
      return;
    }
    if (key === '0') {
      event.preventDefault();
      this.setZoom(1);
      return;
    }
    if (key === '+' || key === '=') {
      event.preventDefault();
      this.setZoom(this.zoom * 1.25);
      return;
    }
    if (key === '-' || key === '_') {
      event.preventDefault();
      this.setZoom(this.zoom / 1.25);
    }
  }

  private selectBrushByNumber(index: number): void {
    if (this.paletteTab === 'wall') {
      const spec = WALL_SPECS[index];
      if (!spec) return;
      this.wallId = spec.id;
      this.tool = 'wall';
    } else if (this.paletteTab === 'terrain') {
      const spec = TERRAIN_SPECS[index];
      if (!spec) return;
      this.terrainId = spec.id;
      this.tool = 'terrain';
    } else {
      const item = MARKER_TOOLS[index];
      if (!item) return;
      this.tool = item.tool;
    }
    this.renderBrushPalette();
    this.syncCursor();
    this.render();
  }

  private onKeyUp(event: KeyboardEvent): void {
    if (event.code === 'Space' || event.key === ' ') {
      if (!this.spacePressed) return;
      this.spacePressed = false;
      this.syncCursor();
      this.render();
    }
  }

  /* ───────────────────────── 连续指针编辑 ───────────────────────── */

  private worldPointFromEvent(event: PointerEvent): Point | null {
    const rect = this.el.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = clamp(((event.clientX - rect.left) / rect.width) * this.map.width, 0, this.map.width);
    const y = clamp(((event.clientY - rect.top) / rect.height) * this.map.height, 0, this.map.height);
    return { x: round2(x), y: round2(y) };
  }

  private updateEraseHighlight(point: Point | null): void {
    if (!point || this.tool !== 'erase') {
      this.highlightWallId = null;
      this.highlightTerrainId = null;
      return;
    }
    const wall = findWallNearPoint(this.map, point.x, point.y);
    if (wall) {
      this.highlightWallId = wall.id;
      this.highlightTerrainId = null;
      return;
    }
    const t = findTerrainShapeAt(this.map, point.x, point.y);
    this.highlightWallId = null;
    this.highlightTerrainId = t ? t.id : null;
  }

  private updateLandmarkDraft(current: Point): void {
    if (!this.landmarkStart) return;
    const m = BORDER_THICKNESS;
    const sx = clamp(this.landmarkStart.x, m, this.map.width - m);
    const sy = clamp(this.landmarkStart.y, m, this.map.height - m);
    const cx = clamp(current.x, m, this.map.width - m);
    const cy = clamp(current.y, m, this.map.height - m);
    const x = Math.min(sx, cx);
    const y = Math.min(sy, cy);
    this.landmarkDraft = { x, y, w: Math.abs(cx - sx), h: Math.abs(cy - sy) };
  }

  private onPointerDown(event: PointerEvent): void {
    if (this.panState !== null || this.activePointerId !== null) return;

    if (event.button === 1 || event.button === 2 || (event.button === 0 && this.spacePressed)) {
      event.preventDefault();
      this.panState = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        scrollLeft: this.el.viewport.scrollLeft,
        scrollTop: this.el.viewport.scrollTop,
      };
      try {
        this.el.canvas.setPointerCapture(event.pointerId);
      } catch {
        // 忽略
      }
      this.syncCursor();
      this.render();
      return;
    }

    if (event.button !== 0) return;
    const point = this.worldPointFromEvent(event);
    if (!point) return;

    event.preventDefault();
    this.hover = point;

    if (this.tool === 'erase') {
      this.updateEraseHighlight(point);
      this.eraseHighlightedShape();
      this.render();
      return;
    }

    if (this.tool === 'player' || this.tool === 'enemy') {
      this.placeSpawn(this.tool, point);
      this.render();
      return;
    }

    this.activePointerId = event.pointerId;
    try {
      this.el.canvas.setPointerCapture(event.pointerId);
    } catch {
      // 忽略
    }

    if (this.tool === 'wall') {
      this.wallDrawStart = point;
    } else if (this.tool === 'terrain') {
      if (isInsideWorld(this.map, point.x, point.y, BORDER_THICKNESS * 0.5)) {
        this.terrainStroke = [point];
      } else {
        this.activePointerId = null;
        this.setStatus('请在边界墙以内的区域涂刷地形', 'warn');
      }
    } else if (this.tool === 'landmark') {
      this.landmarkStart = point;
      this.landmarkDraft = { x: point.x, y: point.y, w: 0, h: 0 };
    }

    this.updateReadout();
    this.render();
  }

  private onPointerMove(event: PointerEvent): void {
    if (this.panState && this.panState.pointerId === event.pointerId) {
      this.el.viewport.scrollLeft = this.panState.scrollLeft - (event.clientX - this.panState.startX);
      this.el.viewport.scrollTop = this.panState.scrollTop - (event.clientY - this.panState.startY);
      return;
    }
    if (this.spacePressed) return;

    const point = this.worldPointFromEvent(event);
    this.hover = point;

    if (this.activePointerId === event.pointerId) {
      if (this.tool === 'terrain' && this.terrainStroke && point && isInsideWorld(this.map, point.x, point.y, BORDER_THICKNESS * 0.5)) {
        const last = this.terrainStroke[this.terrainStroke.length - 1];
        if (dist(last.x, last.y, point.x, point.y) >= 0.9 && this.terrainStroke.length < 300) {
          this.terrainStroke.push(point);
        }
      } else if (this.tool === 'landmark' && this.landmarkStart && point) {
        this.updateLandmarkDraft(point);
      }
      this.updateReadout();
      this.render();
      return;
    }

    if (this.tool === 'erase') {
      const prevW = this.highlightWallId;
      const prevT = this.highlightTerrainId;
      this.updateEraseHighlight(point);
      if (prevW !== this.highlightWallId || prevT !== this.highlightTerrainId) this.render();
    }
    this.updateReadout();
    this.render();
  }

  private onPointerUp(event: PointerEvent): void {
    if (this.panState && this.panState.pointerId === event.pointerId) {
      this.finishPan(event.pointerId);
      return;
    }
    if (this.activePointerId !== event.pointerId) return;

    const point = this.worldPointFromEvent(event);
    if (point) this.hover = point;
    if (this.tool === 'landmark' && this.landmarkStart && point) this.updateLandmarkDraft(point);

    try {
      if (this.el.canvas.hasPointerCapture(event.pointerId)) this.el.canvas.releasePointerCapture(event.pointerId);
    } catch {
      // 忽略
    }

    this.finishStroke();
  }

  private onPointerCancel(event: PointerEvent): void {
    if (this.panState && this.panState.pointerId === event.pointerId) {
      this.finishPan(event.pointerId);
      return;
    }
    if (this.activePointerId !== event.pointerId) return;
    this.resetStrokes();
    this.render();
  }

  private finishPan(pointerId?: number): void {
    if (!this.panState) return;
    if (pointerId !== undefined && this.panState.pointerId !== pointerId) return;
    const id = this.panState.pointerId;
    this.panState = null;
    try {
      if (this.el.canvas.hasPointerCapture(id)) this.el.canvas.releasePointerCapture(id);
    } catch {
      // 忽略
    }
    this.syncCursor();
    this.render();
  }

  private finishStroke(): void {
    if (this.tool === 'wall' && this.wallDrawStart) {
      const start = this.wallDrawStart;
      const end = this.hover ?? start;
      const length = dist(start.x, start.y, end.x, end.y);
      let newWall: MapWall | null = null;
      if (length >= 1.2) {
        if (canPlaceWallShapeAt(this.map, [start, end], this.wallThickness)) {
          newWall = {
            id: makeId('w'),
            wallId: this.wallId,
            shape: 'capsule',
            x1: start.x,
            y1: start.y,
            x2: end.x,
            y2: end.y,
            thickness: round2(this.wallThickness),
          };
        } else {
          this.setStatus('该段墙穿过致命液体或压住出生点，未放置（可先铺桥再画桥栏杆）', 'warn');
        }
      } else if (canPlaceWallShapeAt(this.map, [start], this.wallThickness)) {
        newWall = {
          id: makeId('wc'),
          wallId: this.wallId,
          shape: 'circle',
          x: start.x,
          y: start.y,
          radius: round2(this.wallThickness),
        };
      } else {
        this.setStatus('此处不能放置圆形掩体（不能压住河流/岩浆或出生点）', 'warn');
      }

      if (newWall) {
        const next = cloneMap(this.map);
        next.walls.push(newWall);
        this.commitMap(next, length >= 1.2 ? `已添加 ${length.toFixed(1)} 格连续墙段` : '已添加圆形掩体');
      }
    } else if (this.tool === 'terrain' && this.terrainStroke && this.terrainStroke.length > 0) {
      const pts = this.terrainStroke;
      const spec = getTerrainSpec(this.terrainId);
      let shape: TerrainShape;
      if (pts.length < 2 || dist(pts[0].x, pts[0].y, pts[pts.length - 1].x, pts[pts.length - 1].y) < 1.2) {
        const p = pts[0];
        shape = {
          id: makeId('t'),
          terrainId: this.terrainId,
          kind: 'ellipse',
          cx: p.x,
          cy: p.y,
          rx: round2(this.terrainBrushWidth / 2),
          ry: round2(this.terrainBrushWidth / 2),
        };
      } else {
        shape = {
          id: makeId('tp'),
          terrainId: this.terrainId,
          kind: 'path',
          points: pts.map((p) => ({ ...p })),
          width: round2(this.terrainBrushWidth),
        };
      }

      // 致命地形不能覆盖出生点
      if (spec.lethalToTank) {
        const badSpawn = [this.map.player, this.map.enemy].some(
          (sp) =>
            sp &&
            [0, 1, 2, 3, 4, 5, 6, 7].some((k) => {
              const a = (k * Math.PI) / 4;
              return terrainShapeContains(shape, sp.x + Math.cos(a) * 1.5, sp.y + Math.sin(a) * 1.5);
            }),
        );
        if (badSpawn) {
          this.setStatus('致命河流/岩浆不能覆盖出生点，本次涂刷已取消', 'warn');
          this.resetStrokes();
          this.render();
          return;
        }
      }

      const next = cloneMap(this.map);
      next.terrains.push(shape);
      // 清理被新致命地形直接覆盖的墙（墙不漂在水面/岩浆上）
      let removedWalls = 0;
      if (spec.lethalToTank) {
        next.walls = next.walls.filter((w) => {
          const cx = w.shape === 'capsule' ? (w.x1 + w.x2) / 2 : w.shape === 'circle' ? w.x : w.x + w.w / 2;
          const cy = w.shape === 'capsule' ? (w.y1 + w.y2) / 2 : w.shape === 'circle' ? w.y : w.y + w.h / 2;
          // 若墙中心落在新画液体内部则移除该墙段
          return !terrainShapeContains(shape, cx, cy);
        });
        removedWalls = this.map.walls.length - next.walls.length;
      }
      const label = shape.kind === 'path' ? `连续地形带（宽 ${shape.width.toFixed(1)} 格）` : '圆形地形块';
      this.commitMap(
        next,
        `已添加${label}${removedWalls > 0 ? `，并清理了 ${removedWalls} 段被液体覆盖的墙` : ''}`,
      );
    } else if (this.tool === 'landmark' && this.landmarkDraft) {
      const d = this.landmarkDraft;
      if (d.w >= 2 && d.h >= 2) {
        const kind = (this.el.landmarkKindSelect.value as LandmarkKind) || 'landmark';
        const name = this.el.landmarkNameInput.value.trim() || '未命名区域';
        const newLm: LandmarkRegion = {
          id: makeId('lm'),
          name,
          kind,
          x: round2(d.x),
          y: round2(d.y),
          w: round2(d.w),
          h: round2(d.h),
          note: `编辑器标注的 ${d.w.toFixed(1)}×${d.h.toFixed(1)} 格区域`,
          color: kind === 'landmark' ? '#fbbf24' : kind === 'building-group' ? '#38bdf8' : '#a78bfa',
        };
        const next = cloneMap(this.map);
        next.landmarks = [...cloneLandmarks(next.landmarks), newLm];
        this.commitMap(next, `已添加标注「${name}」`, 'ok');
      }
    }

    this.resetStrokes();
    this.render();
  }

  private eraseHighlightedShape(): void {
    if (this.highlightWallId) {
      const target = this.map.walls.find((w) => w.id === this.highlightWallId);
      const next = cloneMap(this.map);
      next.walls = next.walls.filter((w) => w.id !== this.highlightWallId);
      this.highlightWallId = null;
      this.commitMap(next, target ? '已删除所选墙段/掩体（可撤销）' : '已删除');
      return;
    }
    if (this.highlightTerrainId) {
      const next = cloneMap(this.map);
      next.terrains = next.terrains.filter((t) => t.id !== this.highlightTerrainId);
      this.highlightTerrainId = null;
      this.commitMap(next, '已删除所选地形区域（可撤销）');
    }
  }

  private placeSpawn(tool: 'player' | 'enemy', point: Point): void {
    if (!isInsideWorld(this.map, point.x, point.y, BORDER_THICKNESS + 0.6)) {
      this.setStatus('出生点不能放在外边界墙上', 'warn');
      return;
    }
    if (isLethalAtPoint(this.map, point.x, point.y)) {
      this.setStatus('河流和岩浆会摧毁坦克，出生点不能放在致命地形上！', 'warn');
      return;
    }
    if (this.map.walls.some((w) => wallSignedDistance(w, point.x, point.y) < 0.4)) {
      this.setStatus('出生点不能放在墙体内部，请移到空地', 'warn');
      return;
    }
    const next = cloneMap(this.map);
    const otherKey = tool === 'player' ? 'enemy' : 'player';
    const other = next[otherKey];
    const prev = next[tool];
    next[tool] = { x: point.x, y: point.y };
    if (other && prev && dist(other.x, other.y, point.x, point.y) < 2) {
      next[otherKey] = { x: prev.x, y: prev.y };
    }
    this.commitMap(next, `${tool === 'player' ? '玩家' : '敌方'}出生点已移至 (${point.x.toFixed(1)}, ${point.y.toFixed(1)})`);
  }

  /* ───────────────────────── 撤销重做 ───────────────────────── */

  private pushUndo(snapshot: MapState): void {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  private commitMap(next: MapState, message: string, tone: StatusTone = 'ok'): void {
    this.pushUndo(cloneMap(this.map));
    this.map = next;
    this.afterMapChanged();
    this.setStatus(message, tone);
  }

  private afterMapChanged(): void {
    this.highlightWallId = null;
    this.highlightTerrainId = null;
    this.baseDirty = true;
    this.minimapDirty = true;
    this.syncCanvasSurface();
    this.resetScrollIfFits();
    this.syncUi();
    this.renderBrushPalette();
    this.renderLandmarkList();
    this.persistMap();
    this.render();
  }

  private undo(): void {
    if (this.activePointerId !== null) return;
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push(cloneMap(this.map));
    this.map = prev;
    this.afterMapChanged();
    this.setStatus('已撤销上一步操作', 'info');
  }

  private redo(): void {
    if (this.activePointerId !== null) return;
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(cloneMap(this.map));
    this.map = next;
    this.afterMapChanged();
    this.setStatus('已重做上一步操作', 'info');
  }
}

