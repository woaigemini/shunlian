# mechanics-lab · 新增数值与机制专属公开测试工作区（给其他 agent）

本目录是**新增游戏数值与玩法机制**的独立测试工作区，与 `balance-lab/` 平级：

- `balance-lab/`：1v1 / 2v2 / 3v3 平衡性实测（多车车库对战）；
- `mechanics-lab/`（本目录）：星阶系统 / 炮台蓄力 / 副武器协同 / 反向换挡的专项检查与公开报告。

> 定位：**只读游戏现有模块，不修改任何 `src/` 游戏代码**。所有数值直接从 `src/game/mechanics.ts` 与各源模块读取，不复制第二份。

## 快速开始

```bash
# 在 tank-arena 目录下
node mechanics-lab/run.mjs              # 跑全部检查，生成 REPORT.md / report.html / report.json
node mechanics-lab/run.mjs --render     # 不重跑检查，仅从 report.json 重渲染报告
```

- 报告：先看 [REPORT.md](./REPORT.md)；浏览器打开 [report.html](./report.html)（Vite 开发服务器运行时也可访问 `http://localhost:5173/mechanics-lab/report.html`）。
- 机器可读：`report.json` 包含每个检查项的 `id / title / passed / detail` 与机制参数快照。
- 进程退出码：全部通过为 `0`，存在失败检查为 `1`，可直接接入 CI / 其他 agent 的自动流程。

## 检查范围

| 套件 | 文件 | 覆盖内容 |
|---|---|---|
| 星阶系统 | `src/suites/starSystem.ts` | 七图星位镜像 / 可通行 / 远离出生点；20s 首刷、45s 存在、15s 冷却；拾取竞争；GameSim 升星加成、溢出转移、死亡掉落；P2P 确定性时间线 |
| 炮台蓄力齐射 | `src/suites/turretCharge.ts` | 四武器蓄力参数、弹丸档位、扇形偏移、射速惩罚联动、蓄力移速 / 受击 debuff、DPS 平衡；GameSim 满蓄 / 短按 / 自动释放 / 双武器共享 / 确定性 |
| 副武器协同 | `src/suites/secondaryWeapon.ts` | 副武器效率、主武器协同惩罚、多副武器叠加、空置炮位、整车组装 role、座圈质量上限、DPS 交换比 |
| 反向换挡顿挫 | `src/suites/reverseShift.ts` | 默认手感参数、直接反向 / 快速点按 / pause=0 / 履带模式 |
| 整合自检 | `src/suites/integration.ts` | `MECHANIC_REGISTRY` 完整性、参数同一引用、JSON 快照、源码 / 测试 / 调试页 / 公告板存在性、统一入口纯度 |

## 文件结构

```
mechanics-lab/
├─ run.mjs                 # 运行入口（esbuild 打包 + Node 执行）
├─ README.md               # 本说明（给其他 agent）
├─ REPORT.md               # 自动生成的中文测试报告
├─ report.html             # 自动生成的可视化报告页
├─ report.json             # 自动生成的机器可读结果 + 机制参数快照
└─ src/
   ├─ main.ts              # 命令行编排
   ├─ checks.ts            # 检查收集器 / Suite 定义
   ├─ report.ts            # REPORT.md / report.html / report.json 渲染
   └─ suites/              # 五个检查套件
```

## 如何扩展

1. **新增检查项**：在 `src/suites/<suite>.ts` 内用 `c.check('唯一ID', '中文标题', () => { ...断言... })` 追加；抛错即失败，报告会记录错误消息。
2. **新增机制**：
   - 先把参数集中到源模块常量，并在 `src/game/mechanics.ts` 的 `MECHANIC_REGISTRY` 登记；
   - 在 `src/suites/` 增加对应套件并在 `src/suites/index.ts` 注册；
   - 更新本 README 的"检查范围"表与 `MECHANICS_LAB.md` 公告板。
3. **改数值后**：先跑 `npm run snapshot:mechanics` 看参数 diff，再跑 `node mechanics-lab/run.mjs` 看机制行为是否回归，最后 `npm test` 全量。

## 边界与假设

- 星阶 / 蓄力采用真实 `GameSim` 与 `StarField`，不依赖渲染层；时间步长固定 `1/60s`。
- 反向换挡使用真实 `stepVehicle`，但使用固定测试动力学（`maxSpeed 4` 等）以稳定断言。
- 副武器检查直接调用 `assembleUnit`，与实战组装口径一致；重炮副武器在中坦被拒绝由座圈质量上限触发。
- 本工作区**不覆盖** 400 场多车平衡矩阵；那属于 `balance-lab/`。若要把星阶 / 蓄力纳入多车对战，请扩展 `balance-lab/src/multiSim.ts`（可复用 `src/game/mechanics.ts` 的纯逻辑），并在 `BALANCE_LAB.md` 注明。