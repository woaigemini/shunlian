# 星阶机制 · 跨 Agent 整合工作报告

日期：2026-12-27  
范围：地图四角刷星、升星数值、满星溢出、死亡掉落、星道具/坦克星阶美术、星音效  
状态：已实现并通过当前全量测试与构建；无美术外部资源，表现均为 Canvas 程序化绘制；无音效外部素材，音频均为程序化合成后烘焙。

---

## 1. 功能一句话

地图四角新增成对刷新的星：拾取 +1 星阶（最高 3 星），提供本局永久数值加成；死亡时该坦克全部星阶掉落并立即消失，不可拾取；满 3 星后拾取溢出星时，1v1 自动转为 30s 星辉超载，团队模式可 20s 内转移给队友。

## 2. 文件地图（本功能新增/修改）

### 新增核心模块

| 文件 | 职责 |
|---|---|
| `src/game/starSystem.ts` | 星位生成、确定性刷新、拾取竞争、星阶数值乘数、StarField 运行时 |
| `src/starArt/starArtModel.ts` | 星道具伪 3D 网格、色板、旋转 / 透视 / 浮动纯函数 |
| `src/starArt/starArtTexture.ts` | 星道具 Canvas 绘制、拾取爆闪、`paintStarBody` 共享星体绘制 |
| `src/starArt/starTankArt.ts` | 坦克星阶地面光环、车体星徽、升星 / 超载演出 |
| `src/starArt/index.ts` | 星美术统一出口 |
| `src/starAudio/starAudio.ts` | 星音效纯合成内核（7 个素材、WAV 编码、统计） |
| `src/starAudio/starAudioPlayer.ts` | Web Audio 实时播放封装 |
| `src/starAudio/index.ts` | 星音效统一出口 |
| `scripts/bake-star-audio.mjs` | 星音效 WAV + manifest 烘焙脚本 |
| `public/assets/star/audio/` | 7 个 WAV + `star-audio-manifest.json` |

### 修改既有文件

| 文件 | 修改点 |
|---|---|
| `src/game/sim.ts` | `TankRuntime` 星阶字段、`GameSim.stars`、星事件、死亡掉落、满星溢出/转移、重置与蓝图切换 |
| `src/game/GameApp.ts` | 星道具/星阶渲染、升星演出、播放器生命周期、星事件音效 |
| `beta.html` | 操作提示增加“四角抢星升阶” |
| `package.json` | 新增 `bake:star-audio` 脚本 |
| `tests/starSystem.test.ts` | 星机制 / P2P 确定性测试 |
| `tests/starArtVisual.test.ts` | 星道具美术测试 |
| `tests/starTankArtVisual.test.ts` | 坦克星阶外观测试 |
| `tests/starAudio.test.ts` | 星音效合成 / 烘焙一致性测试 |

---

## 3. 规则与数值（当前实现）

### 3.1 刷新

`STAR_RULES`（`src/game/starSystem.ts:50`）：

- 星位：每张地图 5 个（四角 + 中心），左右严格镜像，按三轮循环刷新：
  - pair 0：西北 + 东南
  - pair 1：西南 + 东北
  - pair 2：地图中心单星
- 首刷：开局 `20s`，首轮必出。
- 后续判定：每 `10s` 一次，`60%` 概率成对刷新。
- 在场上限：`2` 颗（一对）。
- 单颗存在：`45s`。
- 一对全部消失后：`15s` 冷却进入下一对。
- 拾取半径：`1.4` 格。
- 闪烁提示：最后 `6s`。

> 设计意图：45s 覆盖默认中坦从出生点到角落的单程 22–27s；角位离双方出生点约 91–111 格，拿星是明确的时间/路线风险。

### 3.2 星阶加成（每星乘法叠乘，最高 3 星）

`STAR_PER_LEVEL`（`src/game/starSystem.ts:74`）：

- 最大生命：`×1.04 / 星`，3 星 `+12.5%`
- 装填 / 射击间隔：`×0.96 / 星`，3 星约 `-11.5%`
- 极速 / 加速度 / 车体转向：`×1.04 / 星`，3 星 `+12.5%`
- 炮塔平台转速：`×1.05 / 星`，3 星 `+15.8%`

满星溢出超载 `STAR_OVERDRIVE`：

- 持续 `30s`
- 装填 `×0.94`
- 极速 `×1.06`
- 炮塔转速 `×1.08`
- 不增加生命上限，避免临时血量阈值抖动
- 重复拾取只刷新持续时间，不叠加

### 3.3 死亡与团队转移

- 死亡时：`TankRuntime.starLevel` 全部清零；`pendingOverflowStars` 也一并清空；掉落的星不生成可拾取实体，事件 `starDrop` 触发后即消散。
- 每颗星只属于拾取它的坦克，不随击杀者转移。
- 团队模式：`GameSimOptions.starAllies` 非空时启用；满星溢出星进入 20s 转移窗口：
  - `GameSim.transferOverflowStar(from, to)`；
  - 目标未满 3 星 → 目标永久 +1 星；
  - 目标已满 3 星 → 目标获得/刷新星辉超载；
  - 窗口结束未转移 → 自动转为持有者超载。

> 注意：当前 `GameSim` 只有 `player` / `enemy` 两个 TankKey；团队 API 的数据结构已就绪，但真正多人队伍需要先扩展 GameSim 的多坦克运行时。

---

## 4. 关键 API 与事件契约

### 4.1 `StarField`

`src/game/starSystem.ts:260`：

```ts
class StarField {
  get activePickups(): readonly StarPickup[];
  get nextSpawnAt(): number;
  get nextPairIndex(): 0 | 1;
  reset(): void;
  step(time: number): StarFieldEvent[];
  spawnPair(time: number): StarPickup[];
  collectAll(time: number, tanks: readonly StarTankContact[]): StarPickupCollect[];
}
```

- 刷新骰子：`deterministicStarRoll(seq, mapId)`，只依赖地图 id 与序号，P2P 双方一致。
- 星位：`buildStarSites(map)`，四角镜像 + 中心点，避让不可通行/致命地形/出生点。
- 新增地图请运行 `tests/starSystem.test.ts` 的“七张地图”用例覆盖。

### 4.2 `GameSim` 事件

`src/game/sim.ts:339` 起新增：

```ts
{ type: 'starSpawn'; starId; x; y; pair }
{ type: 'starExpire'; starId; x; y }
{ type: 'starPickup'; owner; starId; x; y; level; overflow }
{ type: 'starDrop'; owner; x; y; stars }
{ type: 'starOverdrive'; owner; x; y; duration }
{ type: 'starTransfer'; from; to; x; y; level }
```

其他 Agent 若新增事件消费逻辑（UI / 录像 / 统计），请把以上事件视为稳定接口；不要移除或改变字段语义。

### 4.3 `TankRuntime` 字段

`src/game/sim.ts:216` 起：

```ts
starLevel: 0 | 1 | 2 | 3;
overdriveUntil: number;
overdriveActive: boolean;
pendingOverflowStars: number;
pendingOverflowUntil: number;
```

- `createTankRuntime` 初始化为 0 / false。
- `setPlayerBlueprint` 会保留当前 `starLevel`。
- `GameSim.reset()` 会清零双方星阶、超载、待转移溢出；重置星场。

### 4.4 星美术 API

- `paintStarPickup(ctx, StarPickupPaintOptions)`：世界坐标星道具；参数含 `centerX / centerY / radiusPx / time / seed / alpha / remaining`。
- `paintStarBody(ctx, StarBodyPaintOptions)`：可复用伪 3D 星体。
- `paintStarPickupBurst(ctx, StarPickupBurstPaintOptions)`：拾取爆闪。
- `paintStarTankGroundAura(ctx, StarTankAuraOptions)`：车体地面星环。
- `paintStarTankOverlay(ctx, StarTankAuraOptions)`：车体金色轮廓 + 环绕星徽 + 超载流光。
- `paintStarAscensionFx(ctx, StarAscensionPaintOptions)`：拾取升星 / 超载演出。
- `starTankHullMetrics(hullLengthPx, hullWidthPx)`：车体半长/半宽换算。
- 所有绘制均无外部美术资源、无 DOM 依赖；参数由 `GameApp.drawTank` 传入。

### 4.5 星音效 API

`StarAudioPlayer`（`src/starAudio/starAudioPlayer.ts:18`）：

```ts
unlock(): Promise<void>
setMasterVolume(value: number): void
playSpawn(gain?, delaySec?): number
playPickup(level, gain?, delaySec?): number
playOverflow(gain?, delaySec?): number
playOverdrive(gain?, delaySec?): number
playDrop(stars, gain?, delaySec?): number
play(kind, options?, gain?, delaySec?): number
stopAll(): void
dispose(): void
```

音效素材：`STAR_AUDIO_CLIP_ORDER` 7 个：

- `star-spawn`（1.6s）
- `star-pickup-1`（0.8s）
- `star-pickup-2`（0.98s）
- `star-pickup-3`（1.16s）
- `star-overflow`（0.95s）
- `star-overdrive`（1.35s）
- `star-drop`（0.95s）

音高：D 大调，高音复用基地火控确认音高族（D6≈1175 / A6=1760 / D7≈2349Hz）。

---

## 5. GameApp 接入点

`src/game/GameApp.ts` 中与星相关的主要位置：

- 导入：`StarAudioPlayer`、`paintStarPickupArt`、`paintStarPickupBurst`、`paintStarAscensionFx`、`paintStarTankGroundAura`、`paintStarTankOverlay`、`starTankHullMetrics`、`STAR_TANK_ART`。
- 字段：
  - `starBursts: StarPickupBurstFx[]`：拾取爆闪序列。
  - `starAscensions: StarAscensionFx[]`：升星 / 超载演出序列。
  - `lastStarSpawnCueAt`：星刷新提示音 0.2s 节流。
- 渲染：
  - `render()`：`drawStarPickups` → `drawTank` 内部绘制地面光环 / 车体星徽 → `starAscensions` → `starBursts`。
  - `drawTank()`：`paintStarTankGroundAura` 在底盘之前，`paintStarTankOverlay` 在武器之后。
- 音频：
  - `audio` 类型包含 `star: StarAudioPlayer`。
  - `getAudio()` 创建；`ensureAudio()` 调用 `star.unlock()`；`applyMasterVolumes()` 设置 `0.82`；`destroy` / `reset` / `setActive(false)` / 关闭音效时调用 `star.stopAll()` 或 `star.dispose()`。
  - 事件：
    - `starSpawn` → `playSpawn(gain)`（按与玩家距离 0.1–0.36）
    - `starPickup` → `playPickup` / `playOverflow`
    - `starOverdrive` → `playOverdrive`
    - `starDrop` → `playDrop`
    - `starTransfer` → `playPickup`
  - 敌方事件音量低于己方，避免抢玩家操作反馈。

---

## 6. 美术表现摘要

- 星道具：20 顶点 / 12 面的星形棱柱，绕 Y 轴伪 3D 自转；有地面投影、虚线警戒环、光柱、呼吸光晕、椭圆轨道、轨道光点、移动高光、临期闪烁和拾取爆闪。
- 坦克星阶：
  - 1/2/3 星分别有 1/2/3 层地面星环与 1/2/3 枚环绕车体的伪 3D 星徽；
  - 星阶越高，车体金色轮廓越亮；
  - 超载叠加橙色高频环与车体前后速度流光；
  - 拾取时播放地面扩散环 + 竖直光柱 + 收缩星芒 + 中心闪光。
- 全部为 Canvas 程序化绘制，不依赖 `public/assets` 下的图片。

---

## 7. 构建、测试与烘焙

### 测试

```bash
node scripts/run-tests.mjs tests/starSystem.test.ts
node scripts/run-tests.mjs tests/starArtVisual.test.ts
node scripts/run-tests.mjs tests/starTankArtVisual.test.ts
node scripts/run-tests.mjs tests/starAudio.test.ts
```

当前结果：

- 星机制 / 美术 / 音效专项：**27/27 通过**
- 全量 `npm test`：**654/654 通过**
- `npm run build`：通过

### 烘焙星音效

```bash
npm run bake:star-audio
```

产物：

- `public/assets/star/audio/star-*.wav`（7 个）
- `public/assets/star/audio/star-audio-manifest.json`

> GameApp 播放使用实时合成 `StarAudioPlayer`，烘焙 WAV 主要用于试听、质检与后续素材化；若后续改为“加载 WAV 播放”，可直接使用 manifest 中的 `file` / `duration`。

---

## 8. 其他 Agent 整合建议 / 注意事项

1. **不要整文件回退 `src/game/GameApp.ts` / `src/game/sim.ts`**：这两个文件同时承载其他并行功能（副武器、反向换挡等），请按 hunk 合并。
2. **多坦克团队**：`starAllies` + `transferOverflowStar` 已就绪，但当前 GameSim 只有双方各 1 辆；接入真正的 2v2/3v3 前，需要扩展 TankKey / TankRuntime 集合，不要假设现有 API 已支持多名队友。
3. **P2P 确定性**：`StarField` 使用 `deterministicStarRoll`，不要在星刷新 / 拾取逻辑中加入 `Math.random`；星视觉可以随机，但逻辑必须保持确定性。
4. **新增地图**：保持左右镜像；运行 `starSystem.test.ts` 的七图校验；星位自动避让不可通行 / 致命地形。
5. **改变 TankRuntime 创建/重置流程**：务必保留 `starLevel`、`overdrive*`、`pendingOverflow*` 初始化与 `GameSim.reset()` 的清零；`setPlayerBlueprint` 当前会保留星阶。
6. **音频总线**：`StarAudioPlayer` 有独立 AudioContext / 压缩器；若后续统一音频总线，可替换其内部 unlock / 播放实现，保持 `playSpawn/playPickup/playOverflow/playOverdrive/playDrop/stopAll/dispose` 接口不变。
7. **音效资源**：新增或调参后运行 `npm run bake:star-audio`，`tests/starAudio.test.ts` 会校验 WAV 与 manifest 一致性。
8. **美术模块**：`starArt` 的模型 / 纹理层只依赖 Canvas 2D，不要在模型层引入 DOM 或随机源；现有测试会检查模块边界。

---

## 9. 已知限制

- 当前 1v1 单机 AI 不会主动抢星（敌方 AI 原本就是静止靶），星的经济压力主要体现在 P2P / 未来多人模式。
- 星刷新提示音按玩家与星位的距离衰减，但没有做左右声像定位；若需要 3D 音频可扩展 `playSpawn` 参数。
- 星消失（超时）没有独立音效，避免同屏两颗星反复消失造成噪音干扰。
- 团队转移 API 目前没有对应的 GameApp 队伍 UI / 快捷键；需要有真正队友数据结构后再接。

---

## 10. 当前工作区提示

当前工作区同时存在其他并行功能的未提交改动（副武器 `src/weapons/secondary.ts`、反向换挡 `src/chassis/reverseShiftArt.ts`、菜单 / 单位装配等）。本报告列出的星功能文件为：

```text
src/game/starSystem.ts
src/starArt/
src/starAudio/
tests/starSystem.test.ts
tests/starArtVisual.test.ts
tests/starTankArtVisual.test.ts
tests/starAudio.test.ts
scripts/bake-star-audio.mjs
public/assets/star/audio/
```

涉及共享文件的星功能改动位于 `src/game/GameApp.ts`、`src/game/sim.ts`、`beta.html`、`package.json`；整合时请以这些文件中的星相关 hunks 为准，不要覆盖其他 Agent 的并行功能。