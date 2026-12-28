# 数值与机制改动公告板（公开给所有 agent）

> 本文件与 [BALANCE_LAB.md](./BALANCE_LAB.md) 平级：
> `BALANCE_LAB.md` 负责 1v1 / 2v2 / 3v3 **平衡性实测**，本文件负责**新增游戏数值与玩法机制**的登记、测试与调试。
> 最后更新：2026-12-27

## 1. 一句话入口

- **专属公开测试工作区**：[`mechanics-lab/`](./mechanics-lab/) —— 运行 `npm run test:mechanics`（或 `node mechanics-lab/run.mjs`），自动跑 44 项机制检查并生成 `REPORT.md` / `report.html` / `report.json`；全部通过退出码 0，有失败为 1。
- **代码入口**：[`src/game/mechanics.ts`](./src/game/mechanics.ts) 统一聚合全部机制的常量与纯函数；`MECHANIC_REGISTRY` 提供机制 ID / 参数对象 / 源码 / 测试，可直接遍历。
- **命令行快照**：`npm run snapshot:mechanics`（确定性 JSON；`npm run snapshot:mechanics -- --out mechanics.json` 写入文件）。
- **可视化调试**：`npm run dev` 后打开 `http://localhost:5173/mechanics-debug.html`（星场快进 / 蓄力换算 / 副武器组合 / 换挡参数）。
- **主测试集**：`npm test` 全量回归；`npm test -- tests/mechanics.test.ts` 只跑统一入口自检。

## 2. 已登记机制与当前数值口径

| 机制 | 核心数值（当前） | 参数对象 | 源码 | 测试 |
|---|---|---|---|---|
| 星阶系统 | 首刷 20s 必出；之后每 10s 判定、60% 概率成对刷新；四角 + 中心三轮循环（西北+东南 / 西南+东北 / 中心单星）；单颗 45s；下一轮 15s；拾取半径 1.4 格；最高 3 星；每星生命 +4% / 装填 ×0.96 / 极速 ×1.04 / 炮塔 ×1.05；满星溢出超载 30s（装填 ×0.94 / 极速 ×1.06 / 炮塔 ×1.08）；团队转移窗口 20s | `STAR_RULES` / `STAR_PER_LEVEL` / `STAR_OVERDRIVE` | `src/game/starSystem.ts` | `tests/starSystem.test.ts` |
| 炮台蓄力齐射 | 蓄力弹库 1 发；误触阈值 0.12s；蓄力期间车体移速 ×0.55、受击伤害 ×1.50；四武器参数见下表 | `TURRET_CHARGE_RULES` / `TURRET_CHARGE_MAGAZINE` / `TURRET_CHARGE_MIN_HOLD` / `TURRET_CHARGE_MOVE_DEBUFF` / `TURRET_CHARGE_HIT_VULNERABILITY` | `src/turret/charge.ts` | `tests/chargeShot.test.ts` |
| 副武器协同 | 副武器单发伤害 ×1、射速 ×0.50（重炮 / 标准炮副武器 ×0.35）、散布 ×1.40；每门副武器使主武器射速 −20%、散布 +30% | `SECONDARY_WEAPON_RULES` | `src/weapons/secondary.ts` | `tests/secondaryWeapon.test.ts` / `tests/unitAssembly.test.ts` |
| 反向换挡顿挫 | 触发最小速度 0.3 格/秒；反向判定窗口 0.15s；制动增强 ×1.25；停稳停顿 0.1s（仅 WASD 模式） | `DEFAULT_REVERSE_SHIFT_FEEL` | `src/controlDebug/vehicleSim.ts` | `tests/controlDebug.test.ts` / `tests/reverseShiftArt.test.ts` |
| 战斗车库选择锁定 | 每场战斗选择 1 个完整车库（6 台：3 轻/装甲 + 2 中 + 1 重）；确认后整车库锁定，一次上一辆、阵亡 4 秒补下一辆，6 台耗尽为止 | `GARAGE_BATTLE_RULES` | `src/game/garageBattle.ts` | `tests/garageBattle.test.ts` |
| 人机作战程序 | 12 套 AI 行为脚本（均衡推进 / 直冲基地 / 猎杀坦克 / 集火残血 / 守家防守 / 绕侧游击 / 近战贴脸 / 蓄力齐射 / 拉扯风筝 / 游击消耗 / 全军突击 / 抢星战术）× 4 档操作水平；敌方数量 1/2/3 对应 1v1/2v2/3v3，友方 AI 数量 = 敌方数量 − 1 | `BOT_TACTICS` / `BOT_DIFFICULTIES` | `src/game/bot/tactics.ts` | `tests/bot.test.ts` |
| 神经网络 AI | 5 种独立风格（侵略者 / 狙击手 / 游击者 / 堡垒 / 机会主义者）；20 维战场特征 → MLP → 11 个战术动作；每场以胜利 +1 / 失败 −1 做 REINFORCE，更新权重并持久化；每场挑战都会继续训练 | `NEURAL_STYLES` | `src/game/bot/neural/styles.ts` | `tests/neural.test.ts` |

### 人机难度四档口径

| 难度 | 瞄准抖动 | 瞄准容差 | 射程使用率 | 反应时间 | 一阶提前量 | 自动战术倾向 |
|---|---|---|---|---|---|---|
| 简单 | 0.14 rad | 0.20 rad | 72% | 0.85s | 无 | 均衡推进 / 拉扯 / 游击，偏保守 |
| 普通 | 0.06 rad | 0.10 rad | 90% | 0.40s | 有 | 均衡推进 / 猎杀 / 绕侧 / 蓄力 |
| 困难 | 0.04 rad | 0.07 rad | 95% | 0.25s | 有 | 集火 / 绕侧 / 蓄力 / 抢星 |
| 噩梦 | 0.003 rad | 0.03 rad | 100% | 0.06s | 有 | 集火 / 蓄力 / 风筝 / 全军突击 |

### 神经网络 AI 学习口径

| 项目 | 当前值 |
|---|---|
| 风格 | 5 种：侵略者 / 狙击手 / 游击者 / 堡垒 / 机会主义者，各自独立网络与 localStorage 记录 |
| 输入特征 | 20 维：自身位置 / 航向 / 速度 / 血量、最近敌人相对位置 / 距离 / 血量、双方基地方向、最近星、时间、双方存活数 |
| 网络 | 20 → 36 ReLU → 24 ReLU → 11 个战术动作 logits（动作空间排除「守家防守」） |
| 决策频率 | 每 2.2s 根据战场特征选择一次作战程序，其余时间由 BotController 执行驾驶 / 瞄准 / 开火 |
| 奖励 | 胜利 +1 / 失败 −1 / 平局 0；优势 = reward − 移动平均 baseline；REINFORCE 更新所有本场战术决策 |
| 持久化 | `localStorage`：`tank-arena.neural.v1.<style>`，保存网络权重、episodes / wins / losses / baseline / 最近奖励 |

### 炮台蓄力四武器参数

| 武器 | 蓄力时间 | 弹丸数（最小→满） | 单发伤害倍率 | 穿深倍率 | 弹速倍率 | 散布半角 | 冷却 | 满蓄保持上限 |
|---|---|---|---|---|---|---|---|---|
| 机枪（弹幕倾泻） | 0.9s | 8 → 20 | ×0.90 | ×0.85 | ×1.05 | 5.2° | 3.0s | 0.35s |
| 轻炮（散射速蓄） | 1.0s | 2 → 4 | ×0.70 | ×0.85 | ×0.95 | 3.6° | 2.5s | 0.40s |
| 标准炮（精准齐射） | 1.4s | 2 → 4 | ×0.50 | ×1.00 | ×1.00 | 1.8° | 5.5s | 0.60s |
| 重炮（重击集束） | 1.8s | 2 → 3 | ×0.60 | ×1.30 | ×0.90 | 0.9° | 4.8s | 0.80s |

## 3. 如何跑测试

```bash
# 在 tank-arena 目录下
npm run test:mechanics                      # 专属测试工作区：44 项机制检查 + 生成公开报告
node mechanics-lab/run.mjs                  # 等价命令
node mechanics-lab/run.mjs --render         # 仅从 report.json 重渲染报告
npm test                                    # 全量回归（主测试集）
npm test -- tests/mechanics.test.ts         # 统一入口自检（注册表 / 参数引用 / 快照 / 纯函数）
npm test -- tests/starSystem.test.ts        # 星阶系统
npm test -- tests/chargeShot.test.ts        # 炮台蓄力
npm test -- tests/secondaryWeapon.test.ts   # 副武器协同
npm test -- tests/controlDebug.test.ts      # 底盘驾驶（含反向换挡）
npm run build                               # tsc --noEmit + vite build
```

测试运行器为 `scripts/run-tests.mjs`（esbuild 打包 + Node 内置 test runner），零新增依赖。

## 4. 如何改数值 / 新增机制

1. **只改集中常量**：数值只在对应源文件的参数对象里改（见上表），不要在 `GameApp`、HUD、调试台或测试里复制一份新数值。
2. **新增机制时的接入顺序**：
   - 参数集中为一个导出的只读常量（含完整中文注释说明平衡口径）；
   - 在 `src/game/mechanics.ts` 的 `MECHANIC_REGISTRY` 增加一条登记（`id` / `name` / `params` / `sourceFile` / `testFiles` / `debugAnchor`）；
   - 在 `mechanics-debug.html` 增加对应调试卡片；
   - 补充单元测试，并把测试文件写进登记项。
3. **改完必须自查**：
   - `npm run snapshot:mechanics`：确认 JSON 里只出现预期的数值变化；
   - 跑对应机制测试 + `npm test` 全量 + `npm run build`；
   - 在本文件第 6 节"改动记录"追加一行（日期 / 机制 / 改动 / 文件 / 验证）。
4. **保持确定性（P2P 锁步）**：星阶刷新使用 `deterministicStarRoll`；蓄力扇形在 `deterministic` 模式下无随机抖动；模拟层纯逻辑禁止引入 `Math.random`。
5. **接口联动清单**：若机制产生新事件，需同步 `GameSim` 的 `SimEvent`、`GameApp` 的 HUD / 音效 / 特效、`src/net/onlineTypes.ts` 与 `balance-lab` 的复用层。

## 5. 相关文件导航

| 文件 | 作用 |
|---|---|
| `mechanics-lab/` | **专属公开测试工作区**：五个检查套件 + `REPORT.md` / `report.html` / `report.json` |
| `src/game/mechanics.ts` | 全部机制的只读聚合出口 + `MECHANIC_REGISTRY` + `createMechanicsSnapshot()` |
| `scripts/mechanics-snapshot.mjs` | 命令行快照工具（esbuild 打包 + JSON 输出） |
| `mechanics-debug.html` / `src/mechanicsDebug/` | 可视化数值与机制调试台（不参与成品构建） |
| `tests/mechanics.test.ts` | 统一入口完整性测试 |
| `BALANCE_LAB.md` / `balance-lab/README.md` | 平衡性实测工作入口与规则说明 |

## 6. 改动记录

| 日期 | 类型 | 内容 | 涉及文件 | 验证 |
|---|---|---|---|---|
| 2026-12-27 | 新增 | 星阶系统：地图四角 + 中心三轮循环刷星、拾取升星、死亡掉落、满星溢出超载 | `src/game/starSystem.ts` 等 | `tests/starSystem.test.ts` |
| 2026-12-27 | 新增 | 炮台蓄力齐射：四武器独立蓄力参数、平台共享弹库与冷却、副武器节奏联动 | `src/turret/charge.ts` 等 | `tests/chargeShot.test.ts` |
| 2026-12-27 | 新增 | 副武器协同：副炮位自由装配 + 效率削弱 + 主武器协同惩罚 | `src/weapons/secondary.ts`、`src/unit/assembly.ts` 等 | `tests/secondaryWeapon.test.ts` |
| 2026-12-27 | 新增 | 反向换挡顿挫：增强制动 → 停稳停顿 → 反向给油 | `src/controlDebug/vehicleSim.ts` 等 | `tests/controlDebug.test.ts` |
| 2026-12-27 | 新增 | 战斗车库选择锁定：战斗前选择完整车库（6 台：3 轻/装甲 + 2 中 + 1 重），确认后生成 sessionStorage 整车库锁定快照；游戏内按顺序一次上一辆、阵亡 4 秒补下一辆 | `src/game/garageBattle.ts`、`src/garage/garageModel.ts`、`src/game/garageSelect.ts`、`src/game/sim.ts`、`src/game/GameApp.ts` 等 | `tests/garageBattle.test.ts` |
| 2026-12-27 | 整合 | 新增统一机制入口、命令行快照、可视化调试台与本公告板 | `src/game/mechanics.ts`、`scripts/mechanics-snapshot.mjs`、`mechanics-debug.html`、`tests/mechanics.test.ts` | `npm test`（全量）/ `npm run build` |
| 2026-12-27 | 新增 | 人机对战正式接入机器人：12 套作战程序（从 balance-lab 战术脚本移植）+ 4 档操作水平；GameSim 重构为多单位团队战（1v1 / 2v2 / 3v3），玩家 + 友方 AI 对抗敌方 AI；菜单新增 AI 作战程序选择与人机参数传递 | `src/game/bot/`、`src/game/sim.ts`、`src/game/GameApp.ts`、`src/beta/main.ts`、`src/menuUi/main.ts`、`menu.html` | `npm test -- tests/bot.test.ts` / `npm test`（全量）/ `npx tsc --noEmit` |
| 2026-12-27 | 数值 | 人机四档难度区分：简单 / 普通 / 困难 / 噩梦分别配置瞄准抖动 0.14 / 0.06 / 0.04 / 0.003 rad、射程使用率 72% / 90% / 95% / 100%、反应时间 0.85 / 0.40 / 0.25 / 0.06s、提前量开关与难度战术池；BotController 实际按这些参数生成瞄准点、交战距离和开火节奏 | `src/game/bot/tactics.ts`、`src/game/bot/controller.ts`、`src/game/sim.ts` | `npm test -- tests/bot.test.ts` / `npm test` |
| 2026-12-27 | 修复 | 机器人河流 / 致命地形避让：寻路终点落回最近可通行格、目标直线跨河改走 A*、AI 溺水安全网（不爆炸、回到安全点）；自动战术池移除「守家防守」，避免 3v3 出现完全静止的自动 AI | `src/game/bot/path.ts`、`src/game/bot/controller.ts`、`src/game/sim.ts`、`src/game/bot/tactics.ts` | `npm test -- tests/bot.test.ts` |
| 2026-12-27 | 新增 | 神经网络自我学习 AI：5 种风格、MLP 策略网络、胜负奖惩 REINFORCE、localStorage 持久化与菜单训练进度显示 | `src/game/bot/neural/`、`src/game/sim.ts`、`src/menuUi/main.ts`、`src/beta/main.ts`、`menu.html` | `npm test -- tests/neural.test.ts` |
| 2026-12-27 | 数值 | 标准炮换弹 CD 1.9 → 2.2s（满穿持续 DPS 126 → 109）；蓄力齐射标准炮冷却 2.8 → 3.4s，保持蓄力 / 普通射击持续 DPS 偏差在 ±5% 内 | `src/weapons/catalog.ts`、`src/turret/charge.ts` | `npm test -- tests/chargeShot.test.ts tests/base.test.ts tests/detectorDurability.test.ts` / `npm test` 全量 / `npm run snapshot:mechanics` |
| 2026-12-27 | 测试 | 新增 `mechanics-lab/` 专属公开测试工作区：5 个套件 44 项检查，生成 REPORT.md / report.html / report.json | `mechanics-lab/`、`package.json` | `npm run test:mechanics`（44/44） |
| 2026-12-27 | 数值 | 标准炮蓄力齐射单发伤害倍率 ×0.55 → ×0.50（蓄力爆发下调；蓄力 DPS 约 -8.3%，在 ±5%～-13% 设计区间内） | `src/turret/charge.ts` | `node mechanics-lab/run.mjs` / `npm test -- tests/chargeShot.test.ts` |
| 2026-12-27 | 数值 | 重炮蓄力单发伤害倍率 ×0.65 → ×0.60（满蓄爆发 1014 → 936；蓄力 DPS 约 -8.3%，继续压低重炮蓄力优势） | `src/turret/charge.ts` | `node mechanics-lab/run.mjs` / `npm test -- tests/chargeShot.test.ts` |
| 2026-12-27 | 数值 | 标准炮蓄力共享冷却 3.4 → 3.8s（蓄力 DPS 92.3，较普通射击 -15.4%，继续压低蓄力齐射节奏） | `src/turret/charge.ts` | `node mechanics-lab/run.mjs` / `npm test -- tests/chargeShot.test.ts` |
| 2026-12-27 | 数值 | 四武器蓄力共享冷却大幅延长：机枪 2.0→3.0s、轻炮 1.5→2.5s、标准炮 3.8→5.5s、重炮 3.5→4.8s；蓄力持续 DPS 约 -26%～-36%，保留爆发窗口 | `src/turret/charge.ts` | `node mechanics-lab/run.mjs` / `npm test -- tests/chargeShot.test.ts` |
| 2026-12-27 | 数值 | 蓄力期间车体移速 debuff：最大前进 / 后退速度 ×0.55（`TURRET_CHARGE_MOVE_DEBUFF`），GameSim 与 balance-lab 多车模拟同口径 | `src/turret/charge.ts`、`src/game/sim.ts`、`src/controlDebug/vehicleSim.ts`、`balance-lab/src/multiSim.ts` | 仅数值调整，未新增测试 |
| 2026-12-27 | 数值 | 蓄力期间受击 debuff：蓄力中被炮弹命中时承伤 ×1.50（`TURRET_CHARGE_HIT_VULNERABILITY`），GameSim 与 balance-lab 多车模拟同口径 | `src/turret/charge.ts`、`src/unit/survival.ts`、`src/game/sim.ts`、`balance-lab/src/multiSim.ts` | 仅数值调整，未新增测试 |
| 2026-12-27 | 数值 | 副武器主武器协同射速惩罚回退 0.25 → 0.20；标准炮作为副武器时射速额外降为 ×0.35（专项压低双标准炮，不影响标准炮 + 轻炮 / 重炮混搭） | `src/weapons/secondary.ts` | 仅数值调整，未新增测试 |
| 2026-12-27 | 公式 | 3v3 多车集火惩罚：标准炮在三人编队中的单发伤害 ×0.90（1v1 / 2v2 不变，仅 balance-lab 公式口径） | `balance-lab/src/multiSim.ts` | 仅公式调整，未新增测试 |
| 2026-12-27 | 复测 | balance-lab 扩展至核心矩阵 seed 1/2 双种子 + 新增 4 个策略（拉扯风筝 / 游击消耗 / 全军突击 / 抢星战术），完整 1114 场复测 | `balance-lab/src/tactics.ts` / `scenarios.ts` / `report.ts` | `node balance-lab/run.mjs`（full 1114 场） |

## 7. 覆盖边界与已知缺口

- **balance-lab**：`star-arena` / `charge-arena` 专项已接入星阶与蓄力（1v1 / 2v2 / 3v3 全模式）；核心矩阵使用 seed 1/2 双种子，基础矩阵保持「无星阶 / 无蓄力」基线以维持历史可比性。反向换挡只影响驾驶手感、不改变极速与加速度上限，不进入巡航对战矩阵（由 `tests/controlDebug.test.ts` 覆盖）。星阶团队溢出转移窗口目前统一按自身超载模拟（balance-lab 报告已注明）。
- **调试页**：`mechanics-debug.html` 展示的是纯逻辑换算与星场模拟，不含真实战斗画面；实战表现以 `beta.html` 为准。
- **美术 / 音频**：星阶、蓄力的美术与音效分别位于 `src/starArt`、`src/starAudio`、`src/chargeArt` 等目录，不属于本公告板的数值范围，改动它们不需要同步 `MECHANIC_REGISTRY`。
- **只读聚合约定**：`src/game/mechanics.ts` 不允许实现玩法逻辑；所有逻辑与数值必须留在各自源模块，保证单一数据源。