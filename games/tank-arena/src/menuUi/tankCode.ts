/**
 * 6 位房间码清洗工具。
 *
 * 从 onlineLobby 中拆分出来，避免本地版（local.html）为了这个问题
 * 提前加载联机大厅模块。
 */
export function normalizeTankCode(value: string): string {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z2-9]/g, '')
    .replace(/[IO01]/g, '')
    .slice(0, 6);
}