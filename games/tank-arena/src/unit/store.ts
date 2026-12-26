/**
 * 玩家单位机库（UnitLibrary）：管理玩家自己组装并保存的多辆完整单位
 *
 * - 纯数据与存储逻辑，不操作 DOM，可在 Node 与浏览器中运行；
 * - 浏览器默认使用 localStorage 持久化，测试时可注入任意 StorageLike；
 * - 玩家可以自由保存任何组合（包括违规组合），库只负责忠实存取与标记蓝图内容。
 */

import { createStarterBlueprints, parseUnitBlueprint } from './assembly';
import type { UnitBlueprint } from './types';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ImportResult {
  imported: number;
  skipped: number;
  errors: string[];
}

interface LibraryFile {
  version: 1;
  kind: 'tank-unit-library';
  units: UnitBlueprint[];
}

function cloneBlueprint(bp: UnitBlueprint): UnitBlueprint {
  return JSON.parse(JSON.stringify(bp)) as UnitBlueprint;
}

function defaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis.localStorage !== 'undefined') return globalThis.localStorage;
  } catch {
    // 隐私模式或禁用存储时静默降级为纯内存
  }
  return null;
}

export class UnitLibrary {
  private readonly items: UnitBlueprint[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly storage: StorageLike | null;
  private readonly storageKey: string;
  private seq = 0;

  constructor(options: { storage?: StorageLike | null; storageKey?: string; seedStarters?: boolean } = {}) {
    this.storage = options.storage !== undefined ? options.storage : defaultStorage();
    this.storageKey = options.storageKey ?? 'tank.playerUnits.v1';

    const loaded = this.loadFromStorage();
    if (!loaded && (options.seedStarters ?? true)) {
      for (const starter of createStarterBlueprints()) {
        this.items.push(cloneBlueprint(starter));
      }
      this.persist();
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    this.persist();
    for (const fn of this.listeners) fn();
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      const data: LibraryFile = {
        version: 1,
        kind: 'tank-unit-library',
        units: this.items.map(cloneBlueprint),
      };
      this.storage.setItem(this.storageKey, JSON.stringify(data));
    } catch {
      // 存储写满等异常不影响内存使用
    }
  }

  loadFromStorage(): boolean {
    if (!this.storage) return false;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as { units?: unknown[] };
      if (!parsed || !Array.isArray(parsed.units)) return false;
      this.items.length = 0;
      for (const item of parsed.units) {
        try {
          this.items.push(parseUnitBlueprint(item));
        } catch {
          // 跳过损坏的单条记录
        }
      }
      return this.items.length > 0;
    } catch {
      return false;
    }
  }

  private nextId(): string {
    this.seq += 1;
    return `unit-${Date.now().toString(36)}-${this.seq.toString(36)}`;
  }

  private ensureUniqueId(id: string): string {
    if (!this.items.some((b) => b.id === id)) return id;
    return this.nextId();
  }

  list(): UnitBlueprint[] {
    return this.items.map(cloneBlueprint);
  }

  get(id: string): UnitBlueprint | null {
    const found = this.items.find((b) => b.id === id);
    return found ? cloneBlueprint(found) : null;
  }

  /** 保存蓝图：若 id 已存在则原位更新，否则作为新单位追加 */
  save(blueprint: UnitBlueprint): UnitBlueprint {
    const normalized = parseUnitBlueprint(blueprint);
    const idx = this.items.findIndex((b) => b.id === normalized.id);
    if (idx >= 0) {
      this.items[idx] = normalized;
    } else {
      normalized.id = this.ensureUniqueId(normalized.id);
      this.items.push(normalized);
    }
    const saved = cloneBlueprint(this.items[idx >= 0 ? idx : this.items.length - 1]);
    this.notify();
    return saved;
  }

  /** 始终作为新单位创建（自动分配新 id，绝不覆盖已有单位） */
  create(blueprint: UnitBlueprint): UnitBlueprint {
    const normalized = parseUnitBlueprint(blueprint);
    normalized.id = this.nextId();
    this.items.push(normalized);
    this.notify();
    return cloneBlueprint(normalized);
  }

  duplicate(id: string, newName?: string): UnitBlueprint | null {
    const source = this.get(id);
    if (!source) return null;
    source.id = this.nextId();
    source.name = newName ?? `${source.name} 副本`;
    return this.create(source);
  }

  remove(id: string): boolean {
    const idx = this.items.findIndex((b) => b.id === id);
    if (idx < 0) return false;
    this.items.splice(idx, 1);
    this.notify();
    return true;
  }

  clear(): void {
    this.items.length = 0;
    this.notify();
  }

  resetToStarters(): void {
    this.items.length = 0;
    for (const starter of createStarterBlueprints()) this.items.push(starter);
    this.notify();
  }

  exportAllJson(): string {
    const data: LibraryFile = {
      version: 1,
      kind: 'tank-unit-library',
      units: this.list(),
    };
    return JSON.stringify(data, null, 2);
  }

  exportOneJson(id: string): string | null {
    const bp = this.get(id);
    return bp ? JSON.stringify(bp, null, 2) : null;
  }

  /**
   * 从 JSON 导入（支持单个蓝图对象、蓝图数组、或 { units: [...] } 机库文件）。
   * 非法条目跳过并计入 errors，不会中断整批导入，也不会让已存单位丢失。
   */
  importJson(text: string, mode: 'merge' | 'replace' = 'merge'): ImportResult {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { imported: 0, skipped: 0, errors: ['JSON 语法错误，无法解析'] };
    }

    let list: unknown[];
    if (Array.isArray(parsed)) {
      list = parsed;
    } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { units?: unknown[] }).units)) {
      list = (parsed as { units: unknown[] }).units;
    } else if (parsed && typeof parsed === 'object' && 'profile' in (parsed as object)) {
      list = [parsed];
    } else {
      return { imported: 0, skipped: 0, errors: ['JSON 中未找到单位蓝图或 units 数组'] };
    }

    const valid: UnitBlueprint[] = [];
    const errors: string[] = [];
    list.forEach((item, index) => {
      try {
        valid.push(parseUnitBlueprint(item));
      } catch (err) {
        errors.push(`第 ${index + 1} 项：${err instanceof Error ? err.message : String(err)}`);
      }
    });

    if (mode === 'replace') {
      this.items.length = 0;
    }

    for (const bp of valid) {
      if (mode === 'replace') {
        bp.id = this.ensureUniqueId(bp.id);
        this.items.push(bp);
      } else if (this.items.some((existing) => existing.id === bp.id)) {
        // merge 遇同 id 视为另一辆单位，分配新 id 保留两份，不覆盖玩家已有作品
        bp.id = this.nextId();
        bp.name = `${bp.name}（导入）`;
        this.items.push(bp);
      } else {
        this.items.push(bp);
      }
    }

    if (valid.length > 0 || mode === 'replace') {
      this.notify();
    }

    return { imported: valid.length, skipped: errors.length, errors };
  }
}
