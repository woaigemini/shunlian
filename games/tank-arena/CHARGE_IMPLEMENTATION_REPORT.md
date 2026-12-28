# 炮台蓄力机制实现工作报告

> 面向后续 AGENT / 开发者的整合交接报告  
> 范围：`tank-arena` 战斗主流程 + 炮台蓄力逻辑 + 联机同步 + 程序化美术  
> 状态：代码完成、类型检查通过、全量测试通过、生产构建通过  
> 音效：**已实现蓄力音效（src/chargeAudio）**  
> 激光 / 电磁等专属炮台内容：**未加入**，留作后续专属炮台更新

---

## 1. 交付摘要

本次交付为炮台新增了一套「平台级蓄力齐射」机制：

- 四种武器（机枪 / 轻炮 / 标准炮 / 重炮）全部参与蓄力；
- 同一炮台（同一坦克的整块炮塔平台）上的所有武器共享：
  - 一套蓄力输入；
  - 一个专属蓄力弹库；
  - 一条共享蓄力冷却；
- 蓄力弹库与普通点射弹匣**完全分离**：
  - 蓄力不消耗普通弹药；
  - 蓄力不触发普通换弹；
  - 普通点射不消耗蓄力弹；
  - 普通换弹不会阻止蓄力（只要平台存活且蓄力资源可用）；
- 松开蓄力键时，平台上所有武器**同帧释放**各自弹幕；
- 每轮平台齐射只消耗 **1 发蓄力弹**（`TURRET_CHARGE_MAGAZINE = 1`）；
- 蓄力期间平台武器暂停普通点射，作为爆发取舍；
- 蓄力冷却结束后必须**松开再按**，形成新的按下沿，才能再次蓄力；
- 客户端 / P2P 锁步只新增 `chargeHeld` 输入，不新增服务器侧事件。

本次同时完成了蓄力机制的程序化 Canvas 美术：

- 炮口蓄力光球 / 压力环 / 黄铜粒子；
- 释放齐射的扇形火光 / 冲击环 / 火花 / 枪烟；
- 蓄力弹飞行光环（按弹种区分）；
- 屏幕空间蓄力 HUD 环 / 共享冷却环。

所有美术均沿用现有「精密沙盘」风格：深蓝机械结构、陶瓷灰高光、黄铜弹壳强调，不新增图片或音频资产。

---

## 2. 需求映射

| 需求 | 实现 |
|---|---|
| 炮台新增蓄力机制 | `TankRuntime.charge*` 平台级状态机，`stepTankCharge()` / `releaseTankCharge()` |
| 长按蓄力一段时间 | 长按鼠标右键 / `C`，按各武器 `chargeTime` 充能 |
| 一次性射出更多炮弹 | 松开时平台所有武器同帧释放各自弹幕 |
| 蓄力有 CD | 平台共享 `TankRuntime.chargeCooldown`，释放后开始计时 |
| 不同武器可有不同蓄力机制 | `TURRET_CHARGE_RULES` 为四种武器分别配置蓄力时间、弹丸数、伤害 / 穿深 / 弹速倍率、弹道、冷却、弹种视觉 |
| 可以不是射出原有炮弹 | `ShellState.chargeVisual` 区分 `pellet` / `salvo` / `ap` 独立蓄力弹种 |
| 机枪参与蓄力 | 机枪配置「弹幕倾泻」，满蓄 20 发弹幕 |
| 所有武器在同一个炮台上共享蓄力 CD | `TankRuntime.chargeCooldown` 平台级共享；多武器测试覆盖 |
| 炮台蓄力专属独立弹库，和点射分开 | `TankRuntime.chargeAmmo` / `chargeAmmoMax`，与 `TurretRuntime.ammo` 完全独立 |
| 不要激光 / 电磁 | 仅为常规弹药：霰弹 / 齐射弹 / 穿甲重弹 |
| 美术 / 音效实现 | `src/chargeArt` 视觉 + `src/chargeAudio` 蓄力音效，均已接入 `GameApp` |

---

## 3. 核心架构

### 3.1 平台级蓄力状态

位置：`src/game/sim.ts` → `TankRuntime`

```ts
interface TankRuntime {
  // 平台共享蓄力状态
  charge: number;                  // 当前累计蓄力时长（秒）
  chargeDuration: number;          // 平台满蓄时长（取所有蓄力武器中最长的有效蓄力时间）
  chargeFullHoldLimit: number;     // 满蓄后允许保持的上限（取所有武器最大 fullHoldTime）
  chargeActive: boolean;           // 平台是否正在蓄力
  chargeFullHeld: number;          // 满蓄后已保持的时间
  chargeHeld: boolean;             // 上一帧蓄力键状态（按下沿 / 松开沿）
  chargeCooldown: number;          // 平台共享蓄力冷却剩余
  chargeCooldownDuration: number;  // 上次共享冷却总时长（HUD 用）
  chargeAmmo: number;              // 专属蓄力弹库当前弹量
  chargeAmmoMax: number;           // 专属蓄力弹库容量
}
```

**重要约束：**

- 蓄力状态在 `TankRuntime`，**不在 `TurretRuntime`**；
- 不要把 `chargeCooldown` / `chargeAmmo` 拆回每炮塔独立；
- `TurretRuntime` 只保留普通点射相关字段：`ammo`、`cooldown`、`reloadLeft`、`feedback`、`fireState`。

### 3.2 状态机

入口：`GameSim.step()` → `stepTankWeapons()` → `stepTankCharge()`

流程：

```text
平台冷却推进 + 蓄力弹库补弹
  ↓
平台存在蓄力武器且存活？
  ↓ 是
读取所有蓄力炮塔的 wantsCharge（任一为 true 即平台按住）
  ↓
未蓄力：
  蓄力键按住 + 蓄力弹 > 0 + 冷却为 0 + 新的按下沿
  → 启动平台蓄力
  → 计算 chargeDuration = max(各武器有效 chargeTime)
  ↓
蓄力中：
  - 按住：charge += dt，直到 chargeDuration
  - 松开：releaseTankCharge()
  - 满蓄后保持超过 chargeFullHoldLimit：自动 releaseTankCharge()
  ↓
releaseTankCharge()：
  - 所有蓄力武器按自身进度计算弹丸数
  - 同帧发射各自弹幕
  - 平台只扣 1 发 chargeAmmo
  - 设置共享 chargeCooldown = max(各武器 cooldown × cadence / rateScale)
  - 重置平台蓄力状态
```

### 3.3 专属蓄力弹库

- 常量：`TURRET_CHARGE_MAGAZINE = 1`
- 位置：`src/turret/charge.ts:39`
- `TankRuntime.chargeAmmo` 初始 / 最大均为 1；
- 每次平台齐射扣 1 发；
- `TankRuntime.chargeCooldown` 归零时自动补满到 `chargeAmmoMax`；
- **不读取、不修改 `TurretRuntime.ammo`**；
- **不调用 `applyTurretShotCost()`**，因此不会触发普通换弹 / 射击间隔。

### 3.4 共享冷却

- 每个武器有各自 `cooldown` 配置；
- 一次平台齐射取所有参与武器中**最长**的冷却：

```ts
sharedCooldown = max((spec.cooldown * cadence) / rateScale)
```

- `cadence` 为星阶 / 星辉超载射速倍率；
- `rateScale` 为副武器 / 主武器协同惩罚（`chargeRateScale()`）；
- 冷却期间所有武器都不能蓄力，但普通点射不受影响。

### 3.5 普通点射与蓄力隔离

| 项目 | 普通点射 | 蓄力齐射 |
|---|---|---|
| 输入 | 左键 / 空格 | 右键 / `C` |
| 弹药 | `TurretRuntime.ammo` | `TankRuntime.chargeAmmo` |
| 换弹 | 会触发普通换弹 | 不触发普通换弹 |
| 弹种 | 原武器炮弹 | `pellet` / `salvo` / `ap` 蓄力弹 |
| 射击节奏 | 原 `fireInterval` / `reloadTime` | 各武器 `chargeTime` + 平台共享 CD |
| 蓄力期间 | 被平台蓄力阻塞 | 正常推进 |
| 冷却期间 | 正常可用 | 不能蓄力 |

### 3.6 联机同步

- `StepInput` 新增：
  - `chargeHeld?: boolean`
  - `enemyChargeHeld?: boolean`
- `OnlineInputSnapshot` 新增：`chargeHeld: boolean`
- `InputMessage` 新增：`ch: number`（1 = 按住）
- `mirrorInput()` 会保留 `chargeHeld`
- 旧客户端消息没有 `ch` 时按 `false` 处理
- 蓄力状态由输入序列确定性地推导，**不需要新增服务器侧事件**

---

## 4. 武器蓄力参数

位置：`src/turret/charge.ts:45` → `TurretChargeSpec`，`:78` → `TURRET_CHARGE_RULES`

| 武器 | 机制 | 蓄力 / CD | 弹丸数 | 伤害 / 穿深 / 弹速 | 弹道 | 弹种视觉 |
|---|---|---|---|---|---|---|
| 机枪 | 弹幕倾泻 | 0.9s / 2.0s | 8 → 20 | 90% / 85% / 105% | 扇形 ±5.2° | `pellet` |
| 轻炮 | 散射速蓄 | 1.0s / 1.5s | 2 → 4 | 70% / 85% / 95% | 扇形 ±3.6° | `pellet` |
| 标准炮 | 精准齐射 | 1.4s / 2.8s | 2 → 4 | 55% / 100% / 100% | 扇形 ±1.8° | `salvo` |
| 重炮 | 重击集束 | 1.8s / 3.5s | 2 → 3 | 65% / 130% / 90% | 集束 ±0.9° | `ap` |

补充常量：

- `TURRET_CHARGE_MIN_HOLD = 0.12`：平台最短蓄力时间；低于该时长松开视为误触，不消耗弹库、不触发冷却；
- `chargeShotCountByRatio()`：按各武器自身蓄力比例映射弹丸数；
- `chargeFanOffsets()`：`fan` 扇形 / `cluster` 集束弹道；
- `chargeRateScale()`：副武器射速惩罚对蓄力时间 / 冷却的放大。

平衡口径（单武器满蓄持续 DPS）：

- 轻炮约 -4.8%（相对普通单发）；
- 标准炮约 -0.5%；
- 重炮约 -0.7%；
- 机枪约 -13.2%（相对持续扫射）。

---

## 5. 美术实现（视觉层）

### 5.1 模块

```text
src/chargeArt/
  chargeArtModel.ts    // 纯数据 / 纯函数，零 DOM、零外部依赖
  chargeArtTexture.ts  // Canvas 2D 程序化绘制，只依赖 ./chargeArtModel
  index.ts             // 统一出口
```

### 5.2 绘制 API

| API | 位置 | 用途 |
|---|---|---|
| `paintChargeMuzzleAura()` | `chargeArtTexture.ts:141` | 世界空间炮口蓄力光球 / 三层压力环 / 黄铜粒子 / 满蓄星芒 |
| `paintChargeReleaseBurst()` | `chargeArtTexture.ts:269` | 世界空间齐射扇形火光 / 冲击环 / 火花 / 枪烟 |
| `paintChargeShellAura()` | `chargeArtTexture.ts:388` | 蓄力弹飞行光环 / 双拖尾 / 弹种色核心 |
| `paintChargeWheel()` | `chargeArtTexture.ts:491` | 屏幕空间蓄力 / 共享冷却 HUD 环 |

美术特征：

- 色板：`CHARGE_ART_PALETTE`（`chargeArtModel.ts:19`）；
- 弹种视觉档案：`CHARGE_ART_PROFILES`（`chargeArtModel.ts:60`）；
- 粒子 / 火花：`chargeArtMotes()` / `chargeArtSparks()`，全部使用确定性哈希，不使用随机源；
- `pellet` / `salvo` / `ap` 的环半径、爆闪半径、火花密度按重量感递增；
- HUD 环：12 齿棘轮、进度弧、中心弹种图标、预计弹丸数、黄铜弹库指示、冷却指针；
- **无新增美术资源文件；音频独立于本视觉层**。

### 5.3 GameApp 接入

- `src/game/GameApp.ts:2469`：处理 `chargeRelease`，推入 `chargeBursts` 爆闪；
- `src/game/GameApp.ts:5089`：`drawChargeMuzzleAuras()`，遍历双方坦克与各炮塔；
- `src/game/GameApp.ts:5120`：`drawChargeBursts()`；
- `src/game/GameApp.ts:5137`：`drawChargeWheel()`；
- 蓄力弹飞行循环调用 `paintChargeShellAura()`；
- 普通换弹环和蓄力 HUD 同时出现时，蓄力 HUD 会向右上偏移，避免遮挡。

### 5.4 音效实现

```text
src/chargeAudio/
  chargeAudioModel.ts    // 纯声学参数 / 纯函数，零 DOM
  chargeAudioPlayer.ts   // Web Audio 实时播放在线合成，零音频素材
  index.ts               // 统一出口
```

音效链路：

- **蓄力循环**：`ChargeAudioPlayer.startCharge()` → `updateCharge(progress)`；低频机械张紧音 + 带通气流噪声，随蓄力进度升调；
- **满蓄提示**：`playReady()`，短促金属闭锁「咔—锵」，与视觉满蓄脉冲同步；
- **释放齐射**：`playRelease()`，低频膛压冲击 + 燃气爆裂 + 多枚弹丸错开脆响 + 身管金属余振；
- **冷却结束**：`playRecharged()`，短促泄压嘶声 + 金属回位；
- **生命周期**：`GameApp.ensureAudio()` 解锁，`updateAudio()` 同步蓄力进度，暂停 / 重置 / 静音时 `stopAll(true)`，销毁时 `dispose()`；
- **武器差异**：`chargeAudioModel.ts` 中机枪 / 轻炮 / 标准炮 / 重炮各有独立声学档案，重炮低频下潜最深、释放权重最高；
- 全部为常规炮弹机械声，不使用激光 / 电磁音色。

---

## 6. 代码改动清单

### 新增文件

| 文件 | 说明 |
|---|---|
| `src/turret/charge.ts` | 蓄力参数、弹种、纯函数 |
| `src/chargeArt/chargeArtModel.ts` | 蓄力美术建模 / 粒子数据 |
| `src/chargeArt/chargeArtTexture.ts` | 蓄力美术 Canvas 绘制 |
| `src/chargeArt/index.ts` | 蓄力美术统一出口 |
| `src/chargeAudio/chargeAudioModel.ts` | 蓄力声学参数 / 纯函数 |
| `src/chargeAudio/chargeAudioPlayer.ts` | 蓄力 Web Audio 播放器 |
| `src/chargeAudio/index.ts` | 蓄力音效统一出口 |
| `tests/chargeShot.test.ts` | 蓄力机制 12 项测试 |
| `tests/chargeArtVisual.test.ts` | 蓄力美术 5 项测试 |
| `tests/chargeAudio.test.ts` | 蓄力音效 4 项测试 |

### 修改文件

| 文件 | 说明 |
|---|---|
| `src/game/sim.ts` | 平台级蓄力状态、输入、事件、弹种字段与状态机 |
| `src/game/GameApp.ts` | 右键 / `C` 输入、`chargeRelease` 事件、炮口光球 / 释放爆闪 / 弹体光环 / HUD 接入 |
| `src/net/onlineTypes.ts` | `OnlineInputSnapshot.chargeHeld`、`mirrorInput()` |
| `src/net/onlineBattle.ts` | `InputMessage.ch` 编解码、`EMPTY_INPUT` |
| `src/turret/index.ts` | 导出 `./charge` |

---

## 7. 测试与验证

已执行：

```bash
npx tsc --noEmit       # 通过
npm test               # 756 tests / 188 suites 全部通过
npm run build          # tsc + vite build 通过
```

专项测试：

- `tests/chargeShot.test.ts`（12 项）：
  - 四种武器参数与平衡标定；
  - 标准炮蓄力 → 4 发齐射；
  - 专属弹库消耗、普通弹匣不消耗；
  - 共享冷却；
  - 短按取消；
  - 满蓄自动释放；
  - 重炮穿甲弹；
  - 机枪蓄力弹幕；
  - 主炮 + 副炮同平台共享 1 发蓄力弹 / 共享冷却；
  - 确定性模式弹道复现。
- `tests/chargeArtVisual.test.ts`（5 项）：
  - 三种弹种视觉档案；
  - 确定性粒子 / 火花；
  - HUD 指针 / 文本边界；
  - 4 个绘制 API 可执行；
  - 模块边界与 GameApp 接入检查。
- `tests/chargeAudio.test.ts`（4 项）：
  - 四种武器蓄力声学档案 / 重量感；
  - 蓄力循环频率与释放层次；
  - 声学模型零 DOM / 零 AudioContext；
  - GameApp 音频生命周期接入检查。

---

## 8. 其他 AGENT 整合指南

### 8.1 接入新的渲染 / 特效

可直接使用：

```ts
import {
  paintChargeMuzzleAura,
  paintChargeReleaseBurst,
  paintChargeShellAura,
  paintChargeWheel,
  CHARGE_ART_MODEL,
} from '../chargeArt';
```

- `paintChargeMuzzleAura` 参数坐标是**屏幕像素**（世界坐标 × `CELL`）；
- `paintChargeReleaseBurst` 的 `scale` 建议传炮塔 `sizeScale`；
- `paintChargeShellAura` 的 `scale` 建议与 `paintProjectileFlight` 同口径；
- 所有绘制函数不修改游戏状态，只读传入参数。

### 8.2 接入音频

蓄力音效已实现，可直接复用：

```ts
import { ChargeAudioPlayer } from '../chargeAudio';

audio.charge.playRelease('player-charge', weaponId, shots, 0.9);
```

- 乘员 / 其他系统可监听 `SimEvent.chargeStart` / `chargeReady` / `chargeRelease`；
- `chargeRelease` 带 `owner` / `slotIndex` / `x` / `y` / `shots` / `chargeRatio`；
- 当前 `GameApp` 只在玩家侧播放蓄力音效；如需敌方音效，可复用 `playRelease()` 并降低 `gainScale` 或按距离衰减；
- 不要在每枚弹丸的 `shot` 事件上叠加重音，否则 20 发机枪弹幕会爆音；`playRelease()` 已内部做多层少量脆响。

### 8.3 接入其他输入快照

任何新增的输入通道（回放、录像、AI 训练、其它联机协议）都必须携带：

```ts
chargeHeld: boolean
```

否则蓄力状态无法复现。

### 8.4 接入平衡实验室 / 模拟器

`balance-lab/src/multiSim.ts` 与试车场 `UnitPlaygroundApp` 目前仍使用各自的普通射击循环，**尚未接入蓄力状态机**。如需让它们评估蓄力：

- 复用 `TURRET_CHARGE_RULES` 与 `chargeShotCountByRatio()`；
- 平台蓄力资源按 `TankRuntime.chargeAmmo` / `chargeCooldown` 建模；
- 注意「一轮平台齐射只消耗 1 发蓄力弹」与「多武器同帧齐射」的规则。

### 8.5 重要不可破坏的约束

1. 不要将 `chargeCooldown` / `chargeAmmo` 拆回每个 `TurretRuntime`；
2. 蓄力不要消耗 `TurretRuntime.ammo`，不要触发普通 `reloadLeft`；
3. 普通点射不要消耗 `TankRuntime.chargeAmmo`；
4. 短按（< `TURRET_CHARGE_MIN_HOLD`）必须取消，不能退化为普通单发；
5. 共享冷却取参与武器中的最大冷却，不能取最小值或平均值；
6. 蓄力释放必须同帧遍历所有蓄力武器，不能逐武器独立释放（否则多武器平台会不同步）；
7. 美术层不要引入随机源，现有粒子 / 火花均为确定性哈希，P2P 锁步与截图测试需要可复现。

### 8.6 工作区注意事项

当前工作区存在**大量与本次蓄力无关的既有未提交改动**（平衡实验室、底盘音频、UI、星系统等）。请勿在整合时回滚或格式化这些文件；本报告只对上述蓄力相关文件负责。

---

## 9. 已知未覆盖项

- 本次未新增独立蓄力预览页面；
- 本次未接入 `UnitPlaygroundApp` / `balance-lab` 的蓄力模拟；

- 本次未实现激光 / 电磁等专属炮台内容（按要求留作后续）；
- 蓄力弹库容量目前固定为 1，若后续需要多发储备，可在 `TURRET_CHARGE_MAGAZINE` 和 `TankRuntime.chargeAmmoMax` 上扩展，但需同步调整 HUD 与共享冷却规则。