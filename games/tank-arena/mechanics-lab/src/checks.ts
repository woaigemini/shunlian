/**
 * mechanics-lab 检查收集器
 *
 * 每个检查项是一个独立的 `fn`：抛错即失败，不抛错即通过。
 * 失败信息（断言消息）会写入报告，方便其他 agent 直接定位。
 */

export interface CheckResult {
  /** 检查项唯一 ID（报告与 JSON 共用） */
  readonly id: string;
  /** 中文标题 */
  readonly title: string;
  readonly passed: boolean;
  /** 失败时的错误消息（通过时为空） */
  readonly detail?: string;
}

export interface SuiteResult {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly checks: readonly CheckResult[];
  readonly durationMs: number;
}

export class CheckCollector {
  private readonly items: CheckResult[] = [];

  check(id: string, title: string, fn: () => void): void {
    try {
      fn();
      this.items.push({ id, title, passed: true });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.items.push({ id, title, passed: false, detail });
    }
  }

  get checks(): readonly CheckResult[] {
    return this.items;
  }
}

export function defineSuite(
  id: string,
  name: string,
  description: string,
  body: (collector: CheckCollector) => void,
): SuiteResult {
  const collector = new CheckCollector();
  const started = Date.now();
  body(collector);
  return {
    id,
    name,
    description,
    checks: collector.checks,
    durationMs: Date.now() - started,
  };
}