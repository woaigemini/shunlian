# 平衡性实测工作入口（公开给所有 agent）

本项目的 1v1 / 2v2 / 3v3 平衡性实测工作全部在 [balance-lab/](./balance-lab/) 中，**只读游戏现有模块、未改动任何 `src/` 游戏代码**。

- 结论与数据（先看这个）：[balance-lab/REPORT.md](./balance-lab/REPORT.md)
- 可视化报告页：[balance-lab/report.html](./balance-lab/report.html)（单文件，可直接打开；Vite 开发服务器运行时也可访问 `http://localhost:5173/balance-lab/report.html`）
- 机器可读全量结果：[balance-lab/report.json](./balance-lab/report.json)
- 给其他 agent 的说明（规则、文件结构、如何重跑/扩展）：[balance-lab/README.md](./balance-lab/README.md)
- 新增数值与机制改动公告板（测试 / 调试入口）：[MECHANICS_LAB.md](./MECHANICS_LAB.md)
- 新增数值与机制专属测试工作区：[mechanics-lab/README.md](./mechanics-lab/README.md)（`npm run test:mechanics`）
- 本轮建议：见 `balance-lab/REPORT.md` 第 9.5 节（按 P0–P3 优先级）

## 一分钟了解

- 规则（按用户确认）：每名玩家一个 **6 车车库（3 轻/装甲 + 2 中 + 1 重）**，一场战斗中 **一次只上一辆**，阵亡 4s 后补下一辆；1v1 / 2v2 / 3v3 每方分别 1 / 2 / 3 名玩家。副炮位可自由选择任何武器（仅受小座圈质量上限约束），副武器射速 ×0.50 / 散布 ×1.40（重炮副武器射速 ×0.35），每门副武器使主武器射速 ×0.80 / 散布 ×1.30。
- 测试内容：**9 个不同坦克配置车库**（5 个公平主矩阵 + 重坦先发 + 2 个副炮自由变体 + 1 个自由滑条/违规漏洞车库）× **12 个不同战斗战术脚本**（含新增拉扯风筝 / 游击消耗 / 全军突击 / 抢星战术），实际跑对战；完整模式共 **1114 场**（核心矩阵 seed 1/2 双种子，竞技场无基地淘汰 + 真实地图 plains/city 基地模式 + 星阶 / 蓄力机制专项），约 2.5–3 分钟跑完。
- 新机制：星阶系统（四角成对 + 中心单星刷星 / 拾取升星 / 死亡掉落 / 满星超载）、炮台蓄力齐射（平台共享蓄力弹库与冷却）、反向换挡顿挫（仅驾驶手感）；基础矩阵保持无机制基线，星阶与蓄力分别由 `star-arena` / `charge-arena` 专项套件开启。
- 复现：在项目根目录执行 `node balance-lab/run.mjs`（完整）/ `--quick`（快速）/ `--no-sim`（仅静态审计）/ `--render`（只重渲染报告）。

## 本轮复测结果（2026-12-27 · full · 1114 场 · 200.2s · 副武器 0.20 / 标准炮副武器 ×0.35 + 基地总攻 600s / 无上限复测）

1. **P0 漏洞无回归**：`createTankRuntime` 对战入口硬校验 `compatible === true`；「极限拉满车库」对 4 个合法车库实测 **0 胜 24 负 0 平**，违规蓝图全部无法入场。
2. **P1 标准炮已回到目标区间**：3v3 远程标准炮 **75%**（65–75% 上沿）、2v2 **63%**、1v1 **53%**（50–65%）。标准炮分布在三种模式均达标，暂不需要全局加装填。
3. **P1 基地模式已可评估**：212 场基地对局基地被摧毁 **20 场**、平局 **23 场（11%）**、超时 **0 场**；600s 总攻 + 基地模式不设时间上限已对齐，基地数据恢复可用。基地摧毁率仍偏低，建议继续观察总攻窗口与守家 / 冲基地战术的平衡。
4. **P2 重炮 / 近战**：3v3 重炮突击 **47%**、近战速射 **41%**、出厂默认 59%、混编均衡 28%；1v1 近战速射 **75%**、重炮突击 13%。重炮突击在 3v3 回到中位，近战仍偏弱。
5. **P2 战术（模拟层）**：3v3 竞技场拉扯风筝 **79%** / 绕侧游击 66% / 猎杀坦克 54% / 游击消耗 54% / 均衡推进 52% / 集火残血 45% / 近战贴脸 36% / 全军突击 **16%**；2v2 均衡推进 / 拉扯风筝并列 68%；1v1 游击消耗 64%。全军突击连续垫底，建议复核其 AI 走位与接战逻辑。
6. **P2 副炮自由变体（观察项）**：双标准炮车库 1v1 **50%** / 2v2 **58%** / 3v3 **83%**；重炮标准混搭车库 1v1 50% / 2v2 25% / 3v3 50%。本轮已回退主武器协同射速惩罚 0.25 → 0.20，并将标准炮作为副武器时射速降至 ×0.35；1v1 / 2v2 已回到区间，3v3 仍超 65% 上限，建议只针对 3v3 的双标准炮做专门约束。
7. **P2 新机制复测（本轮新增专项）**：星阶专项 72 场（1v1 / 2v2 / 3v3 各 24）场均拾取 **1.3 颗**、结束星级 **0.0**、超时 **14 场**；炮台蓄力齐射专项 60 场得分率 **56%**（1v1 **60%** / 2v2 **40%** / 3v3 **68%**），处于 35–65% 可控区间；抢星战术 vs 均衡推进 12 场仅 **42%**（2 胜 4 负 6 平），抢星策略收益有限。
8. **P3 统计功效**：核心矩阵已从单种子扩到 **seed 1/2 双种子**（每对 4 场，总 1114 场），单种子噪声明显降低；但 1v1 最强 75% vs 最弱 13%（差 62 个百分点）仍需 4–6 个种子 + Wilson 区间复核后再定关键数值。

## 本轮测试状态

- **新机制验收**：`tests/bot.test.ts`（12 套 AI 作战程序 × 4 档难度、团队编队、行为、寻路、远程输入）全部通过；`tests/garageBattle.test.ts`（每场选择 1 台 / 锁定快照 / 生命周期）全部通过。
- `npm run test:mechanics`：**44/44 通过**（星位检查已按新版地图「4 角落 + 中心 = 5」对齐）。
- `npm test`：**701/741 通过，40 项失败**，集中在基地选址 / 城墙 / 基地整合、地图（`desert` 5 !== 4 星位、地图顺序 / 距离）等；新机制（人机作战程序 / 战斗车库锁定）本身全部通过。当前地图 / 基地测试与最新地图改动尚未对齐。

## 新增机制数值与调试入口（2026-12-27）

本轮新增的四套机制统一收口在 [src/game/mechanics.ts](./src/game/mechanics.ts)（只读聚合层，不改变游戏行为）；完整公告板（数值口径、改动流程、覆盖边界与改动记录）见 [MECHANICS_LAB.md](./MECHANICS_LAB.md)。

| 机制 | 参数对象 | 源码 | 测试 |
|---|---|---|---|
| 星阶系统 | `STAR_RULES` / `STAR_PER_LEVEL` / `STAR_OVERDRIVE` | `src/game/starSystem.ts` | `tests/starSystem.test.ts` |
| 炮台蓄力齐射 | `TURRET_CHARGE_RULES` / `TURRET_CHARGE_MAGAZINE` / `TURRET_CHARGE_MIN_HOLD` | `src/turret/charge.ts` | `tests/chargeShot.test.ts` |
| 副武器协同 | `SECONDARY_WEAPON_RULES` | `src/weapons/secondary.ts` | `tests/secondaryWeapon.test.ts` |
| 反向换挡顿挫 | `DEFAULT_REVERSE_SHIFT_FEEL` | `src/controlDebug/vehicleSim.ts` | `tests/controlDebug.test.ts` |

- **统一注册表**：`MECHANIC_REGISTRY`（ID / 中文名 / 参数对象 / 源码 / 测试）与 `createMechanicsSnapshot()`；其他 agent 可直接遍历，不必跨模块找常量。
- **命令行快照**：`npm run snapshot:mechanics`（或 `node scripts/mechanics-snapshot.mjs --out mechanics.json`），输出确定性的机制参数 JSON，便于 diff 与回归对比。
- **可视化调试**：`npm run dev` 后打开 `http://localhost:5173/mechanics-debug.html`：真实 `StarField` 快进 / 刷星 / 拾取模拟、蓄力弹丸数与 DPS 换算、主副武器组合生效参数对比、换挡参数表。
- **测试**：`npm test -- tests/mechanics.test.ts` 验证注册表完整性、参数同一引用与统一出口行为；全量回归直接执行 `npm test`。
- **覆盖状态**：balance-lab 的 `star-arena` / `charge-arena` 专项已接入星阶与蓄力（1v1 / 2v2 / 3v3，含充分的机制边界注明）；基础矩阵（核心矩阵 seed 1/2）保持「无星阶 / 无蓄力」基线以维持与历史数据的可比性。反向换挡只影响驾驶手感，不改变极速与加速度上限，因此不进入巡航对战矩阵，改由 `tests/controlDebug.test.ts` 覆盖。
- **专属工作区联动**：`mechanics-lab/`（44 项机制检查）当前 **44/44 通过**，覆盖星阶 / 蓄力 / 副武器 / 换挡的纯逻辑与 GameSim 行为；`npm test` 全量 **701/741 通过（40 项基地 / 地图相关失败；人机 / 车库新机制测试通过）**。balance-lab 负责多车对战层面的 1114 场实测（核心矩阵 seed 1/2 双种子），两者均直接读取 `src/game/mechanics.ts` 与各源模块，避免数值副本漂移。
