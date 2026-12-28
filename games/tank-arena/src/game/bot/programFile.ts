/*! © @woaigemini · 坦克对战 · 署名与水印保留协议见 ATTRIBUTION.md */
/**
 * 人机对战 · 作战程序文件协议（TA-TACTIC/1）
 *
 * 本模块只读取「声明式 JSON 配置」，不执行任何脚本 / 代码：
 * - 文件必须是 UTF-8 JSON 对象，最大 32 KB；
 * - 必须携带 protocol = "tank-arena-tactic" 与 version = 1；
 * - 只允许协议白名单内的字段，任何未知字段都会被拒绝（防止夹带可执行内容或篡改游戏数值）；
 * - id 必须使用 custom- 前缀，避免覆盖内置作战程序；
 * - 所有枚举 / 布尔 / 数值都做严格类型与范围校验；
 * - 作战程序只影响 AI 行为参数，不能修改武器、装甲、伤害等游戏数值。
 *
 * 协议示例（同时作为下载模板）：
 * {
 *   "protocol": "tank-arena-tactic",
 *   "version": 1,
 *   "id": "custom-my-tactic",
 *   "name": "我的作战程序",
 *   "description": "沿侧翼推进，保持远距离消耗对手。",
 *   "targetPriority": "nearest",
 *   "focusFire": false,
 *   "basePriority": "after-tanks",
 *   "movement": "flank",
 *   "orbit": true,
 *   "engageRangeFactor": 0.9
 * }
 */

import type { BotMovement, BotTacticDef, BotTargetPriority } from './tactics';

export const TACTIC_PROGRAM_PROTOCOL = 'tank-arena-tactic';
export const TACTIC_PROGRAM_VERSION = 1;
export const TACTIC_PROGRAM_LABEL = 'TA-TACTIC/1';
/** 单个程序文件最大 32 KB（含 UTF-8 字节）；防止读取过大的本地文件 */
export const TACTIC_PROGRAM_MAX_BYTES = 32 * 1024;
export const TACTIC_PROGRAM_MAX_NAME_LENGTH = 24;
export const TACTIC_PROGRAM_MAX_DESCRIPTION_LENGTH = 160;

export type TacticProgramErrorCode =
  | 'file-type'
  | 'file-too-large'
  | 'empty-file'
  | 'invalid-json'
  | 'invalid-root'
  | 'protocol-mismatch'
  | 'version-mismatch'
  | 'unknown-field'
  | 'missing-field'
  | 'invalid-field';

export class TacticProgramFileError extends Error {
  readonly code: TacticProgramErrorCode;

  constructor(code: TacticProgramErrorCode, message: string) {
    super(message);
    this.name = 'TacticProgramFileError';
    this.code = code;
  }
}

export interface TacticProgramParseResult {
  /** 通过协议校验、可直接交给 BotController 使用的作战程序 */
  readonly definition: BotTacticDef;
  /** 原始文件文本（已通过大小校验） */
  readonly source: string;
}

interface JsonObject {
  readonly [key: string]: unknown;
}

const REQUIRED_FIELDS = [
  'protocol',
  'version',
  'id',
  'name',
  'description',
  'targetPriority',
  'focusFire',
  'basePriority',
  'movement',
  'orbit',
  'engageRangeFactor',
] as const;

const OPTIONAL_FIELDS = ['defendRadius', 'charge', 'starFocus'] as const;

const ALLOWED_FIELDS: ReadonlySet<string> = new Set([...REQUIRED_FIELDS, ...OPTIONAL_FIELDS]);

const TARGET_PRIORITIES: readonly BotTargetPriority[] = ['nearest', 'lowest-hp'];
const BASE_PRIORITIES: readonly BotTacticDef['basePriority'][] = ['after-tanks', 'first'];
const MOVEMENTS: readonly BotMovement[] = ['advance', 'rush-base', 'defend', 'flank', 'hold-mid'];

/** 自定义程序 ID：custom- 前缀 + 小写字母 / 数字 / 连字符，3~39 字符，不允许以连字符结尾 */
const CUSTOM_PROGRAM_ID_PATTERN = /^custom-[a-z0-9][a-z0-9-]{0,31}$/;
/** 名称 / 描述中禁止出现控制字符（避免终端注入与不可见内容） */
const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function fail(code: TacticProgramErrorCode, message: string): never {
  throw new TacticProgramFileError(code, message);
}

function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readStringField(
  object: JsonObject,
  field: string,
  minLength: number,
  maxLength: number,
): string {
  const raw = object[field];
  if (typeof raw !== 'string') fail('invalid-field', `字段 ${field} 必须是字符串`);
  const value = raw.trim();
  if (value.length < minLength) fail('invalid-field', `字段 ${field} 不能为空`);
  if (value.length > maxLength) fail('invalid-field', `字段 ${field} 超过 ${maxLength} 字符上限`);
  if (CONTROL_CHAR_PATTERN.test(value)) fail('invalid-field', `字段 ${field} 含有非法控制字符`);
  return value;
}

function readBooleanField(object: JsonObject, field: string): boolean {
  const raw = object[field];
  if (typeof raw !== 'boolean') fail('invalid-field', `字段 ${field} 必须是布尔值（true / false）`);
  return raw;
}

function readEnumField<T extends string>(object: JsonObject, field: string, allowed: readonly T[]): T {
  const raw = object[field];
  if (typeof raw !== 'string' || !(allowed as readonly string[]).includes(raw)) {
    fail('invalid-field', `字段 ${field} 必须是以下值之一：${allowed.join(' / ')}`);
  }
  return raw as T;
}

function readNumberField(object: JsonObject, field: string, min: number, max: number): number {
  const raw = object[field];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    fail('invalid-field', `字段 ${field} 必须是有限数字`);
  }
  if (raw < min || raw > max) fail('invalid-field', `字段 ${field} 必须在 ${min} ~ ${max} 之间`);
  return raw;
}

function readOptionalBooleanField(object: JsonObject, field: string): boolean | undefined {
  if (!Object.prototype.hasOwnProperty.call(object, field)) return undefined;
  return readBooleanField(object, field);
}

function readOptionalIntegerField(
  object: JsonObject,
  field: string,
  min: number,
  max: number,
): number | undefined {
  if (!Object.prototype.hasOwnProperty.call(object, field)) return undefined;
  const raw = object[field];
  if (typeof raw !== 'number' || !Number.isInteger(raw)) {
    fail('invalid-field', `字段 ${field} 必须是整数`);
  }
  if (raw < min || raw > max) fail('invalid-field', `字段 ${field} 必须在 ${min} ~ ${max} 之间`);
  return raw;
}

/**
 * 解析并校验作战程序文件文本。
 * 校验失败会抛出 TacticProgramFileError，调用方无需再做二次校验。
 */
export function parseTacticProgram(source: string): TacticProgramParseResult {
  if (typeof source !== 'string') fail('invalid-json', '文件内容必须是文本');
  // Windows 记事本保存 UTF-8 时可能带 BOM：先剥离，再按标准 JSON 解析
  const text = source.replace(/^\uFEFF/, '');
  if (text.trim().length === 0) fail('empty-file', '文件内容为空');
  if (text.length > TACTIC_PROGRAM_MAX_BYTES) {
    fail('file-too-large', `文件超过 ${Math.round(TACTIC_PROGRAM_MAX_BYTES / 1024)} KB 上限`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail('invalid-json', '不是合法的 JSON，请检查括号、引号与逗号');
  }

  if (!isJsonObject(parsed)) fail('invalid-root', 'JSON 根节点必须是对象（不能是数组或基础值）');

  const root = parsed;

  const protocol = root.protocol;
  if (typeof protocol !== 'string' || protocol !== TACTIC_PROGRAM_PROTOCOL) {
    fail('protocol-mismatch', `协议标识必须是 ${TACTIC_PROGRAM_PROTOCOL}`);
  }
  const version = root.version;
  if (version !== TACTIC_PROGRAM_VERSION) {
    fail('version-mismatch', `协议版本必须是 ${TACTIC_PROGRAM_VERSION}`);
  }

  for (const key of Object.keys(root)) {
    if (!ALLOWED_FIELDS.has(key)) {
      fail('unknown-field', `不允许的字段：${key}（TA-TACTIC/1 只接受声明式作战参数）`);
    }
  }
  for (const field of REQUIRED_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(root, field)) {
      fail('missing-field', `缺少必填字段：${field}`);
    }
  }

  const id = readStringField(root, 'id', 8, 39);
  if (!CUSTOM_PROGRAM_ID_PATTERN.test(id) || id.endsWith('-')) {
    fail('invalid-field', 'id 必须以 custom- 开头，仅包含小写字母 / 数字 / 连字符，长度 8~39');
  }
  const name = readStringField(root, 'name', 1, TACTIC_PROGRAM_MAX_NAME_LENGTH);
  const description = readStringField(root, 'description', 1, TACTIC_PROGRAM_MAX_DESCRIPTION_LENGTH);
  const targetPriority = readEnumField(root, 'targetPriority', TARGET_PRIORITIES);
  const focusFire = readBooleanField(root, 'focusFire');
  const basePriority = readEnumField(root, 'basePriority', BASE_PRIORITIES);
  const movement = readEnumField(root, 'movement', MOVEMENTS);
  const orbit = readBooleanField(root, 'orbit');
  const engageRangeFactor = readNumberField(root, 'engageRangeFactor', 0.3, 1.2);
  const defendRadius = readOptionalIntegerField(root, 'defendRadius', 4, 24);
  const charge = readOptionalBooleanField(root, 'charge');
  const starFocus = readOptionalBooleanField(root, 'starFocus');

  const definition: BotTacticDef = Object.freeze({
    id,
    name,
    description,
    targetPriority,
    focusFire,
    basePriority,
    movement,
    orbit,
    engageRangeFactor,
    ...(defendRadius !== undefined ? { defendRadius } : {}),
    ...(charge !== undefined ? { charge } : {}),
    ...(starFocus !== undefined ? { starFocus } : {}),
  });

  return { definition, source };
}

/** 把作战程序序列化为标准 TA-TACTIC/1 JSON（保存到本地存储 / 下载模板共用） */
export function serializeTacticProgram(definition: BotTacticDef): string {
  const payload: Record<string, unknown> = {
    protocol: TACTIC_PROGRAM_PROTOCOL,
    version: TACTIC_PROGRAM_VERSION,
    id: definition.id,
    name: definition.name,
    description: definition.description,
    targetPriority: definition.targetPriority,
    focusFire: definition.focusFire,
    basePriority: definition.basePriority,
    movement: definition.movement,
    orbit: definition.orbit,
    engageRangeFactor: definition.engageRangeFactor,
  };
  if (definition.defendRadius !== undefined) payload.defendRadius = definition.defendRadius;
  if (definition.charge !== undefined) payload.charge = definition.charge;
  if (definition.starFocus !== undefined) payload.starFocus = definition.starFocus;
  const text = JSON.stringify(payload, null, 2);
  // 输出前自校验：任何写出的程序文件 / 存储记录都必须符合 TA-TACTIC/1
  parseTacticProgram(text);
  return text;
}

/** 生成符合协议的示例文件，供菜单「下载协议模板」使用 */
export function createTacticProgramTemplate(): string {
  return serializeTacticProgram({
    id: 'custom-my-tactic',
    name: '我的作战程序',
    description: '沿侧翼推进，保持远距离消耗对手；可按协议修改参数后导入。',
    targetPriority: 'nearest',
    focusFire: false,
    basePriority: 'after-tanks',
    movement: 'flank',
    orbit: true,
    engageRangeFactor: 0.9,
  });
}

/** 只接受 .json 文件，避免误选可执行文件或压缩包 */
export function isTacticProgramFileName(fileName: string): boolean {
  return /\.json$/i.test(fileName);
}

function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new TacticProgramFileError('file-type', '读取本地文件失败'));
    reader.readAsText(file, 'utf-8');
  });
}

/**
 * 读取电脑上的作战程序文件（浏览器 File API 入口）。
 * 该接口只读取用户主动选择的本地文件，不上传、不写入网络。
 */
export async function readTacticProgramFile(file: File): Promise<TacticProgramParseResult> {
  if (!file || typeof file.name !== 'string') {
    fail('file-type', '请选择一个作战程序文件');
  }
  if (!isTacticProgramFileName(file.name)) {
    fail('file-type', '只支持 .json 作战程序文件');
  }
  if (file.size > TACTIC_PROGRAM_MAX_BYTES) {
    fail('file-too-large', `文件超过 ${Math.round(TACTIC_PROGRAM_MAX_BYTES / 1024)} KB 上限`);
  }
  const source = await readFileAsText(file);
  return parseTacticProgram(source);
}