# 坦克对战 · 数值与机制测试报告（公开）

- 生成时间：2026-12-28T05:52:00.636Z
- 运行耗时：1.17 s
- 检查项：**44** 项，通过 **44**，失败 **0**
- 套件：5 个（星阶 / 蓄力 / 副武器 / 换挡 / 整合自检）
- 定位：本目录是**新增数值与机制**的专属公开测试工作区，只读游戏模块，不修改任何 `src/` 游戏代码。

## 1. 结论

**全部 44 项检查通过。** 四套新增机制与统一入口均处于可测试状态。

## 2. 分套件结果

| 套件 | 检查项 | 通过 | 失败 | 耗时 |
|---|---|---|---|---|
| 星阶系统（`star-system`） | 11 | 11 | 0 | 0.83 s |
| 炮台蓄力齐射（`turret-charge`） | 13 | 13 | 0 | 0.34 s |
| 副武器协同（`secondary-weapon`） | 9 | 9 | 0 | 0.00 s |
| 反向换挡顿挫（`reverse-shift`） | 5 | 5 | 0 | 0.00 s |
| 整合自检（`integration`） | 6 | 6 | 0 | 0.00 s |

## 3. 失败明细

无。
## 4. 检查项总表

| 套件 | 检查项 | 结果 |
|---|---|---|
| star-system | 七张地图星位：4 个角落 + 中心共 5 个、镜像、可通行、非致命、远离出生点（`star-sites-all-maps`） | ✔ |
| star-system | 开局 20s 首刷必出：一对 2 颗、pair0、存在 45s（`star-first-spawn`） | ✔ |
| star-system | 一对星消失后进入 15s 冷却，之后可再次刷新（`star-expire-cooldown`） | ✔ |
| star-system | 拾取竞争：最近优先、同距按输入顺序、同帧可各拿一颗（`star-pickup-competition`） | ✔ |
| star-system | 刷新骰子只依赖地图与序号，双方 P2P 无需交换随机数（`star-deterministic-roll`） | ✔ |
| star-system | 星阶倍率：每星乘法叠乘，0 星为 1，3 星口径符合设计（`star-multipliers`） | ✔ |
| star-system | GameSim 拾取两颗星：2 星、生命上限 ×1.04²、极速与炮塔转速同步生效（`star-gamesim-pickup`） | ✔ |
| star-system | 满 3 星拾取溢出星：进入 20s 转移窗口，可转给队友（`star-gamesim-overflow-team`） | ✔ |
| star-system | 死亡掉落全部星且掉落物不可拾取，星阶与生命上限归零（`star-gamesim-death-drop`） | ✔ |
| star-system | 双份确定性 GameSim 的刷星时间线完全一致（P2P 锁步）（`star-deterministic-timeline`） | ✔ |
| star-system | STAR_RULES 关键口径：上限 2 颗、最高 3 星、超载 30s、团队窗口 20s（`star-rule-sanity`） | ✔ |
| turret-charge | 四种武器均有独立蓄力机制且参数互相区分（`charge-specs`） | ✔ |
| turret-charge | 蓄力档位按比例映射弹丸数：比例 0 → 1 发，满蓄 → maxShots（`charge-shot-count`） | ✔ |
| turret-charge | 扇形展开左右对称；重炮集束在确定性模式下沿同一方向（`charge-fan-offsets`） | ✔ |
| turret-charge | 副武器射速惩罚正确放大蓄力节奏：射速 ×0.5 → 蓄力 ×2（`charge-rate-scale`） | ✔ |
| turret-charge | 满蓄持续 DPS 不高于普通射击，四武器均保持最低 55% 持续输出（`charge-dps-balance`） | ✔ |
| turret-charge | 四武器蓄力共享冷却全部按本轮大胆延长后的口径生效（`charge-cooldown-calibration`） | ✔ |
| turret-charge | 标准炮换弹 CD 2.2s、蓄力冷却 5.5s、单发伤害 ×0.50 的持续 DPS 标定一致（`charge-standard-reload-calibration`） | ✔ |
| turret-charge | 重炮蓄力单发伤害 ×0.60、冷却 4.8s 的持续 DPS 标定一致（`charge-heavy-calibration`） | ✔ |
| turret-charge | 标准炮满蓄齐射：4 发、只耗 1 发蓄力弹、普通弹匣不动、进入共享冷却（`charge-gamesim-full`） | ✔ |
| turret-charge | 短按不足最小蓄力时间：取消且不消耗弹库 / 不触发冷却（`charge-gamesim-short`） | ✔ |
| turret-charge | 满蓄后继续按住 fullHoldTime 自动释放，不能无限保持（`charge-gamesim-auto-release`） | ✔ |
| turret-charge | 同平台主炮 + 副炮：蓄力时长取更慢武器，同帧齐射、只耗 1 发弹（`charge-dual-platform`） | ✔ |
| turret-charge | 确定性模式下相同输入产生完全一致的齐射弹道（`charge-deterministic`） | ✔ |
| secondary-weapon | 规则口径：副武器射速 ×0.50 / 散布 ×1.40，重炮 / 标准炮副武器 ×0.35（`secondary-rule-values`） | ✔ |
| secondary-weapon | 主标准炮 + 副轻炮：副武器射速减半、散布 ×1.4，伤害 / 穿深不变（`secondary-apply`） | ✔ |
| secondary-weapon | 两门副武器：主武器射速 ×0.60、散布 ×1.60（按数量线性叠加）（`secondary-stack`） | ✔ |
| secondary-weapon | 重炮作为副武器：射速 ×0.35（额外受限），伤害与穿深保持目录值（`secondary-heavy-rate`） | ✔ |
| secondary-weapon | 主炮位空置时副炮位自动成为主武器基准，不承受副武器削弱（`secondary-empty-slots`） | ✔ |
| secondary-weapon | 中坦双标准炮组装：角色标注正确，主 / 副武器参数均按规则生效（`secondary-assembly`） | ✔ |
| secondary-weapon | 中坦副炮位重型武器因座圈承载超重被拒绝（TURRET_MASS_EXCEEDED）（`secondary-mass-limit`） | ✔ |
| secondary-weapon | 双炮总 DPS 高于单主炮，但低于两门武器满额之和（用精度 / 重量换火力）（`secondary-dps-tradeoff`） | ✔ |
| secondary-weapon | 中文摘要包含副武器效率与主武器协同惩罚（`secondary-summary`） | ✔ |
| reverse-shift | 默认手感参数：0.3 格/秒触发、0.15s 窗口、×1.25 制动、0.1s 停顿（`reverse-shift-defaults`） | ✔ |
| reverse-shift | 行驶中直接反向：先增强制动，约 0.1s 停稳，再反向加速（`reverse-shift-direct`） | ✔ |
| reverse-shift | 快速点按换向（松油门一帧后立即反向）同样触发停稳顿挫（`reverse-shift-tap`） | ✔ |
| reverse-shift | pause=0 时关闭额外停稳顿挫，仅保留增强制动（`reverse-shift-pause-off`） | ✔ |
| reverse-shift | 履带模式不经过反向换挡状态机（`reverse-shift-tracks-mode`） | ✔ |
| integration | 全部机制登记且 ID 唯一（`integration-registry`） | ✔ |
| integration | 注册表 params 直接引用源模块常量（无漂移副本）（`integration-params-identity`） | ✔ |
| integration | JSON 快照结构稳定、可序列化、两次生成完全一致（`integration-snapshot`） | ✔ |
| integration | 源码 / 测试 / 调试页 / 快照脚本 / 公告板全部存在（`integration-files`） | ✔ |
| integration | 统一入口为纯逻辑聚合：不引用 DOM / Canvas / 随机数（`integration-pure-entry`） | ✔ |
| integration | 公开测试文件实际包含全部机制的用例（`integration-test-count`） | ✔ |

## 5. 机制参数快照

```json
{
  "schema": 1,
  "count": 7,
  "mechanics": [
    {
      "id": "star-system",
      "name": "星阶系统",
      "category": "progression",
      "summary": "地图四角星位成对刷新；拾取每颗星获得 1 级本局永久加成（最高 3 星），死亡全部掉落；满星溢出转为 30s 星辉超载。",
      "sourceFile": "src/game/starSystem.ts",
      "testFiles": [
        "tests/starSystem.test.ts"
      ],
      "params": {
        "rules": {
          "firstRollDelay": 20,
          "retryInterval": 10,
          "spawnChance": 0.6,
          "firstSpawnGuaranteed": true,
          "starLifetime": 45,
          "nextPairDelay": 15,
          "pickupRadius": 1.4,
          "overflowTransferWindow": 20,
          "overdriveDuration": 30,
          "maxActiveStars": 2
        },
        "perLevel": {
          "maxHp": 1.04,
          "reload": 0.96,
          "hullSpeed": 1.04,
          "turretSpeed": 1.05
        },
        "overdrive": {
          "reload": 0.94,
          "hullSpeed": 1.06,
          "turretSpeed": 1.08
        }
      }
    },
    {
      "id": "turret-charge",
      "name": "炮台蓄力齐射",
      "category": "fire-control",
      "summary": "按住蓄力键整平台一起充能，蓄力期间车体移速 ×0.55、受击伤害 ×1.50；松开释放各自弹幕，蓄力弹库与普通弹匣分离，释放后进入平台共享冷却。",
      "sourceFile": "src/turret/charge.ts",
      "testFiles": [
        "tests/chargeShot.test.ts"
      ],
      "params": {
        "magazine": 1,
        "minHold": 0.12,
        "moveDebuff": 0.55,
        "hitVulnerability": 1.5,
        "weapons": {
          "machine-gun": {
            "label": "弹幕倾泻",
            "pattern": "fan",
            "visual": "pellet",
            "chargeTime": 0.9,
            "minChargeTime": 0.12,
            "minShots": 8,
            "maxShots": 20,
            "damageScale": 0.9,
            "penetrationScale": 0.85,
            "speedScale": 1.05,
            "spreadDeg": 5.2,
            "cooldown": 3,
            "fullHoldTime": 0.35
          },
          "light-cannon": {
            "label": "散射速蓄",
            "pattern": "fan",
            "visual": "pellet",
            "chargeTime": 1,
            "minChargeTime": 0.15,
            "minShots": 2,
            "maxShots": 4,
            "damageScale": 0.7,
            "penetrationScale": 0.85,
            "speedScale": 0.95,
            "spreadDeg": 3.6,
            "cooldown": 2.5,
            "fullHoldTime": 0.4
          },
          "standard-cannon": {
            "label": "精准齐射",
            "pattern": "fan",
            "visual": "salvo",
            "chargeTime": 1.4,
            "minChargeTime": 0.2,
            "minShots": 2,
            "maxShots": 4,
            "damageScale": 0.5,
            "penetrationScale": 1,
            "speedScale": 1,
            "spreadDeg": 1.8,
            "cooldown": 5.5,
            "fullHoldTime": 0.6
          },
          "heavy-cannon": {
            "label": "重击集束",
            "pattern": "cluster",
            "visual": "ap",
            "chargeTime": 1.8,
            "minChargeTime": 0.25,
            "minShots": 2,
            "maxShots": 3,
            "damageScale": 0.6,
            "penetrationScale": 1.3,
            "speedScale": 0.9,
            "spreadDeg": 0.9,
            "cooldown": 4.8,
            "fullHoldTime": 0.8
          }
        }
      }
    },
    {
      "id": "secondary-weapon",
      "name": "副武器协同",
      "category": "loadout",
      "summary": "副炮位可自由安装任何武器（仅受座圈质量上限约束）；副武器射速 / 散布受效率削弱，同时主武器按副武器数量吃协同惩罚。",
      "sourceFile": "src/weapons/secondary.ts",
      "testFiles": [
        "tests/secondaryWeapon.test.ts",
        "tests/unitAssembly.test.ts"
      ],
      "params": {
        "rules": {
          "damageScale": 1,
          "fireRateScale": 0.5,
          "fireRateScaleByWeapon": {
            "heavy-cannon": 0.35,
            "standard-cannon": 0.35
          },
          "spreadScale": 1.4,
          "primaryFireRatePenaltyPerSecondary": 0.2,
          "primarySpreadPenaltyPerSecondary": 0.3
        }
      }
    },
    {
      "id": "reverse-shift",
      "name": "反向换挡顿挫",
      "category": "handling",
      "summary": "行驶中突然反打方向时先增强制动、停稳后短暂停顿再反向给油，避免无缝倒车；只影响驾驶手感，不改变极速与加速度上限。",
      "sourceFile": "src/controlDebug/vehicleSim.ts",
      "testFiles": [
        "tests/controlDebug.test.ts",
        "tests/reverseShiftArt.test.ts"
      ],
      "params": {
        "feel": {
          "minSpeed": 0.3,
          "inputWindow": 0.15,
          "brakeBoost": 1.25,
          "pause": 0.1
        }
      }
    },
    {
      "id": "bot-programs",
      "name": "人机作战程序",
      "category": "ai",
      "summary": "人机对战 1v1 / 2v2 / 3v3 的 AI 行为库：12 套作战程序（推进 / 直冲基地 / 集火 / 守家 / 绕侧 / 蓄力 / 抢星等）与 4 档操作水平；所有 AI 共用同一套 BotController，仅参数不同。",
      "sourceFile": "src/game/bot/tactics.ts",
      "testFiles": [
        "tests/bot.test.ts"
      ],
      "params": {
        "tactics": [
          {
            "id": "balanced",
            "name": "均衡推进",
            "description": "沿最短路径推进；遇敌先打坦克、无敌再打基地；保持主武器 75% 有效射程绕圈。",
            "targetPriority": "nearest",
            "focusFire": false,
            "basePriority": "after-tanks",
            "movement": "advance",
            "orbit": true,
            "engageRangeFactor": 0.75
          },
          {
            "id": "rush-base",
            "name": "直冲基地",
            "description": "无视路上坦克，只要基地进入视线与射程就优先轰基地，贴脸绕圈躲炮塔。",
            "targetPriority": "nearest",
            "focusFire": false,
            "basePriority": "first",
            "movement": "rush-base",
            "orbit": true,
            "engageRangeFactor": 0.75
          },
          {
            "id": "hunter",
            "name": "猎杀坦克",
            "description": "团队集火最近的可见敌方坦克，清完有生力量后才转火基地。",
            "targetPriority": "nearest",
            "focusFire": true,
            "basePriority": "after-tanks",
            "movement": "advance",
            "orbit": true,
            "engageRangeFactor": 0.75
          },
          {
            "id": "focus-weak",
            "name": "集火残血",
            "description": "团队优先集火当前血量最低的敌方坦克，快速造成减员形成多打少。",
            "targetPriority": "lowest-hp",
            "focusFire": true,
            "basePriority": "after-tanks",
            "movement": "advance",
            "orbit": true,
            "engageRangeFactor": 0.75
          },
          {
            "id": "defend",
            "name": "守家防守",
            "description": "不主动出击，停在己方基地炮塔射界内；敌人进入射程才接战，借基地炮塔打反手。",
            "targetPriority": "nearest",
            "focusFire": true,
            "basePriority": "after-tanks",
            "movement": "defend",
            "orbit": true,
            "engageRangeFactor": 0.8,
            "defendRadius": 10
          },
          {
            "id": "flank",
            "name": "绕侧游击",
            "description": "先绕到敌方基地侧翼再压进，保持 90% 有效射程远距离输出，不正面冲门。",
            "targetPriority": "nearest",
            "focusFire": false,
            "basePriority": "after-tanks",
            "movement": "flank",
            "orbit": true,
            "engageRangeFactor": 0.9
          },
          {
            "id": "brawler",
            "name": "近战贴脸",
            "description": "压到 45% 有效射程内绕圈贴脸，最大化近距火力与散布优势。",
            "targetPriority": "nearest",
            "focusFire": false,
            "basePriority": "after-tanks",
            "movement": "advance",
            "orbit": true,
            "engageRangeFactor": 0.45
          },
          {
            "id": "charge-volley",
            "name": "蓄力齐射",
            "description": "保持 80% 有效射程，平台蓄满后四类武器同帧齐射；蓄力冷却期用普通射击过渡。",
            "targetPriority": "nearest",
            "focusFire": false,
            "basePriority": "after-tanks",
            "movement": "advance",
            "orbit": true,
            "engageRangeFactor": 0.8,
            "charge": true
          },
          {
            "id": "kite",
            "name": "拉扯风筝",
            "description": "始终保持在主武器 100% 有效射程上沿，敌人逼近就后撤，利用射程差消耗对手。",
            "targetPriority": "nearest",
            "focusFire": false,
            "basePriority": "after-tanks",
            "movement": "advance",
            "orbit": true,
            "engageRangeFactor": 1
          },
          {
            "id": "skirmish",
            "name": "游击消耗",
            "description": "控中场打游击：保持 70% 有效射程绕圈，优先补刀残血目标，不主动冲基地。",
            "targetPriority": "lowest-hp",
            "focusFire": false,
            "basePriority": "after-tanks",
            "movement": "hold-mid",
            "orbit": true,
            "engageRangeFactor": 0.7
          },
          {
            "id": "all-in",
            "name": "全军突击",
            "description": "不绕圈、直线压上，45% 有效射程内集火最近目标；基地模式为基地优先的强攻策略。",
            "targetPriority": "nearest",
            "focusFire": true,
            "basePriority": "first",
            "movement": "rush-base",
            "orbit": false,
            "engageRangeFactor": 0.45
          },
          {
            "id": "star-chaser",
            "name": "抢星战术",
            "description": "星阶开启时全队主动抢己方近角星，拿星后回中接战；无星时按均衡推进。",
            "targetPriority": "nearest",
            "focusFire": false,
            "basePriority": "after-tanks",
            "movement": "advance",
            "orbit": true,
            "engageRangeFactor": 0.75,
            "starFocus": true
          }
        ],
        "difficulties": [
          {
            "id": "easy",
            "name": "简单",
            "en": "RECRUIT",
            "desc": "AI 瞄准慢、还击少，适合熟悉操作。",
            "aimToleranceRad": 0.2,
            "aimErrorRad": 0.14,
            "fireRangeFactor": 0.72,
            "reactionTime": 0.85,
            "leadTargets": false
          },
          {
            "id": "normal",
            "name": "普通",
            "en": "REGULAR",
            "desc": "AI 正常瞄准与走位，会主动还击。",
            "aimToleranceRad": 0.1,
            "aimErrorRad": 0.06,
            "fireRangeFactor": 0.9,
            "reactionTime": 0.4,
            "leadTargets": true
          },
          {
            "id": "hard",
            "name": "困难",
            "en": "VETERAN",
            "desc": "AI 反应更快，会绕侧与集火基地。",
            "aimToleranceRad": 0.07,
            "aimErrorRad": 0.04,
            "fireRangeFactor": 0.95,
            "reactionTime": 0.25,
            "leadTargets": true
          },
          {
            "id": "nightmare",
            "name": "噩梦",
            "en": "NIGHTMARE",
            "desc": "AI 几乎不失误，持续压制与预判走位。",
            "aimToleranceRad": 0.03,
            "aimErrorRad": 0.003,
            "fireRangeFactor": 1,
            "reactionTime": 0.06,
            "leadTargets": true
          }
        ]
      }
    },
    {
      "id": "neural-ai",
      "name": "神经网络 AI",
      "category": "ai",
      "summary": "5 种独立风格的神经网络人机 AI（侵略者 / 狙击手 / 游击者 / 堡垒 / 机会主义者）：网络按战场特征选择作战程序，每场战斗以胜利 +1 / 失败 -1 为奖励做 REINFORCE 更新，权重与战绩持久化到 localStorage。",
      "sourceFile": "src/game/bot/neural/styles.ts",
      "testFiles": [
        "tests/neural.test.ts"
      ],
      "params": {
        "styles": [
          {
            "id": "aggressive",
            "name": "侵略者",
            "en": "AGGRESSOR",
            "description": "压迫式 neural AI：偏好猎杀、全军突击与贴脸，学习如何把战斗拖进近距火力圈。",
            "initialTactic": "hunter",
            "tacticPrior": {
              "hunter": 1.6,
              "all-in": 1.35,
              "rush-base": 1.1,
              "brawler": 1.25,
              "focus-weak": 0.9,
              "balanced": 0.3
            }
          },
          {
            "id": "sniper",
            "name": "狙击手",
            "en": "SNIPER",
            "description": "远程 neural AI：偏好蓄力齐射、拉扯风筝与集火，学习保持射程优势并用齐射惩罚冒进。",
            "initialTactic": "charge-volley",
            "tacticPrior": {
              "charge-volley": 1.8,
              "kite": 1.45,
              "focus-weak": 1,
              "balanced": 0.25,
              "flank": 0.35
            }
          },
          {
            "id": "guerrilla",
            "name": "游击者",
            "en": "GUERRILLA",
            "description": "机动 neural AI：偏好绕侧、游击消耗与拉扯，学习如何避开正面火力并持续换位。",
            "initialTactic": "flank",
            "tacticPrior": {
              "flank": 1.65,
              "skirmish": 1.4,
              "kite": 1.2,
              "star-chaser": 0.65,
              "hunter": 0.5
            }
          },
          {
            "id": "fortress",
            "name": "堡垒",
            "en": "FORTRESS",
            "description": "稳健 neural AI：偏好均衡推进、猎杀与游击，学习用更保守的节奏换血并守住优势。",
            "initialTactic": "balanced",
            "tacticPrior": {
              "balanced": 1.5,
              "hunter": 1.15,
              "skirmish": 1,
              "kite": 0.75,
              "focus-weak": 0.55
            }
          },
          {
            "id": "opportunist",
            "name": "机会主义者",
            "en": "OPPORTUNIST",
            "description": "抓机会的 neural AI：偏好集火残血、抢星与猎杀，学习收割低血量目标和滚雪球。",
            "initialTactic": "focus-weak",
            "tacticPrior": {
              "focus-weak": 1.75,
              "star-chaser": 1.35,
              "hunter": 1.05,
              "flank": 0.75,
              "balanced": 0.3
            }
          }
        ]
      }
    },
    {
      "id": "garage-battle-lock",
      "name": "战斗车库选择锁定",
      "category": "loadout",
      "summary": "每场战斗前选择 1 个完整车库（6 台：3 轻/装甲 + 2 中 + 1 重）；确认后生成本场整车库锁定快照，战斗按顺序一次上一辆、阵亡 4 秒补下一辆，6 台耗尽为止。",
      "sourceFile": "src/game/garageBattle.ts",
      "testFiles": [
        "tests/garageBattle.test.ts"
      ],
      "params": {
        "rules": {
          "tanksPerGarage": 6,
          "lightOrArmorSlots": 3,
          "mediumSlots": 2,
          "heavySlots": 1,
          "deployOneAtATime": true,
          "reinforceDelaySeconds": 4,
          "lockOnConfirm": true,
          "unlockAfterBattle": true,
          "maxLockedBattleGarages": 1
        }
      }
    }
  ]
}
```

## 6. 复现与扩展

```bash
# 在 tank-arena 目录下
node mechanics-lab/run.mjs            # 跑全部检查并生成报告
node mechanics-lab/run.mjs --render   # 仅从 report.json 重渲染报告
npm test -- tests/mechanics.test.ts   # 统一入口自检（主测试集）
```

新增检查：在 `mechanics-lab/src/suites/` 对应文件里用 `c.check(...)` 追加，然后重跑；
新增机制：先登记到 `src/game/mechanics.ts` 的 `MECHANIC_REGISTRY`，再在本工作区补套件。

