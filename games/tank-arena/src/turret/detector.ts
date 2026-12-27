/**
 * 炮台转盘探测器（红外 / 雷达）：规格标定、转盘平台代价与纯逻辑探测
 *
 * 【模块定位】
 * - 探测器是加装在坦克「共用炮台转盘」（转动平台）上的平台附件：不与某一座炮塔绑定、不占炮塔位，
 *   而是和转盘一起存在——转盘转多少度，探测器的朝向就跟着转多少度；
 *   同一底盘的主/副炮塔与探测器共用同一个平台转角（整合层传 sim.turrets[0].angle）。
 * - 每块转盘只有 1 个探测器附件位：红外 / 雷达二选一（不能同时装，避免“精确 + 全向 + 敌我识别”全都要）。
 * - 本模块只负责设计标定与纯逻辑（探测结果 = 地图接触数据 DetectorContact），
 *   不含美术 / 渲染 / 音频 / 界面，也不改动 GameSim / GameApp；
 *   大地图与后续小地图直接消费 DetectorContact 绘制标记即可。
 *
 * 【一、两种探测器的定位与平衡】
 * 1) 红外探测器（主动红外扫描 · 精度型 · 方向性）
 *    - 扫描：以转盘朝向为中线的 ±30° 扇形（视场 60°），探测距离 80 格；
 *      光束沿扇区弧线以光速 c 往复扫掠（−30° → +30° → −30° …，跑来回）。
 *    - 输出：目标真实位置（精确坐标）+ 方位（目标车体朝向 targetHeading、炮台朝向、相对转盘中心的方位角 azimuth）。
 *    - 不区分敌我：没有 IFF 应答，扫到的所有车辆（含友军）统一输出 iff='unknown' 的同一类接触；
 *      接触不携带目标 id / 阵营（trackId 只是不透明航迹号），地图无法据接触区分敌我。
 *    - 遮挡：与既有视线同口径（复用 mapModel 的视线遮挡物与射线）：墙体、灌木、树林阻挡；
 *      目标位于草丛（conceal）内不被探测；己方基地城墙不遮挡己方探测器，敌方基地城墙照常遮挡。
 *    - 定位：打的是「精确点名」——知道目标在哪、朝哪、炮口朝哪，但必须先让转盘把扇区指过去。
 * 2) 雷达探测器（无线电回波 + IFF 应答 · 覆盖型 · 全向）
 *    - 辐射：以转盘中心为圆心 360° 全向发射圆波脉冲，圆波波前以光速 c 向外膨胀到 60 格；
 *      脉冲周期 1.0s（每 1.0s 发射一圈新圆波）。
 *    - 输出：概略位置圆点——回波按极坐标量化（距离 4 格一档、方位 5° 一档），圆点落在量化格中心；
 *      误差半径 e(d) = √((Δr/2)² + (d·sin(Δθ/2))²) ≈ 2.00–3.29 格（随距离增大），
 *      且位置最多滞后一个脉冲周期（1.0s）：只能告诉“大概在哪一片”，不能直接当火控精度用。
 *    - 能区分敌我：带 IFF 应答，接触输出 iff='friendly' | 'enemy'，地图可只把 enemy 圆点当敌情显示。
 *    - 遮挡：只有实体墙体（含地图边界）阻挡电波；草丛、灌木、树林不阻挡（电波穿透植被，与红外互补）；
 *      己方基地城墙不遮挡己方雷达，敌方基地城墙照常遮挡。
 *    - 定位：打的是「全向预警」——不用转盘对准、360° 全向、敌我分明，但位置粗、有节拍滞后。
 *
 * 【二、光速探测的实现口径】
 * - 光速 c = 3×10⁸ 格/秒（1 格按 1 m 计），两种探测器的传播速度都等于 c。
 * - 红外：光束尖端沿弧线的速度严格等于 c。往返一周弧长 L = 4·R·θ_half = 4×80×(π/6) ≈ 167.55 格，
 *   周期 T = L / c ≈ 5.59×10⁻⁷ s（每秒往复约 179 万次）→ 一个往返周期内整个 60° 扇区被扫过两遍；
 *   常规仿真步长（1/60 s ≈ 16.7 ms）远大于 T，所以每个仿真步内扇区里的目标必然被扫到、接触实时刷新；
 *   实现上仍精确计算「光束扫到目标方位」的时刻作为 detectedAt（扇区中线最多等 T/2 ≈ 0.28 µs，
 *   扇区边缘最多等一个周期 T），微步长（dt < T）下严格等光束扫到才登记。
 * - 雷达：圆波波前半径 r(t) = min(R_radar, (t − t_pulse)·c)，到 60 格只需 2×10⁻⁷ s，
 *   每圈脉冲瞬间覆盖全向；接触的 detectedAt = 脉冲发射时刻 + 目标距离 / c（光速传播延迟），
 *   微步长下同样严格等波前到达才落图。
 * - 对比：同为光速、传播延迟都可忽略（≤ 2×10⁻⁷ s）；两者真正的差异来自扫描形态（方向扇区 vs 全向圆波）、
 *   信息质量（精确位置 + 方位 vs 量化圆点）、IFF（无 vs 有）与刷新节拍（连续 vs 1.0s 脉冲）。
 *
 * 【三、独立耐久度与被打掉（可被击毁的转盘模块）】
 * - 探测器是转盘上的独立外露模块，有独立的耐久度（HP）与抗穿防御（DEF），与坦克车体 / 基地 / 墙体同走
 *   武器域 evaluateHit 结算（穿深、距离衰减、未击穿门槛完全一致）：
 *     红外：HP 60 / DEF 40 / 受弹半径 0.28 格；雷达：HP 100 / DEF 40 / 受弹半径 0.36 格。
 *   - 受弹判定：以转盘中心（车体中心）为圆心、spec.hitRadius 为半径的独立受弹圆；炮弹线段（上一帧 → 本帧）
 *     与受弹圆求交（resolveDetectorShellHit），命中则按 applyWeaponHitToDetector 结算；
 *     命中探测器的炮弹被探测器吸收（不继续伤害车体）——打掉前它替车体挡下命中转盘中心的那一发。
 *   - 击毁阈值（DEF 40，0 距离满穿）：
 *     机枪（穿深 105 / 单发 20）：红外 3 发（0.2s）、雷达 5 发（0.4s）；
 *     轻炮（穿深 150 / 单发 95，间隔 0.85s）：红外 1 发、雷达 2 发（间隔 0.85s）；
 *     标准炮（178 / 240）、重炮（330 / 520）：两者均 1 发。
 *     超出有效射程后随距离衰减：如机枪 20 格外单发约 2.14、轻炮 26 格外约 21.28，远距离很难打掉。
 *   - 雷达更大更耐打（HP 100、受弹半径 0.36 格）但更容易被命中；红外更小更难命中（0.28 格）但一碰就碎（HP 60）。
 *   - 被打掉（HP 归零）后：
 *     · 立即停止探测：接触清空（tracks / pending 清空），不再产生光束 / 圆波（frame.beam / wave = null）；
 *     · 从转盘上脱落：质量、惯量、核心功耗一并卸除——转盘方向机与整车机动回到未装探测器水平
 *       （运行时用 detectorOperationalSpec(state, spec) 取有效规格：被打掉返回 null，传给 evaluatePlatformWithDetector 即回到基准）；
 *     · 已失效的探测器不再拦截炮弹（segmentDetectorT 返回 null），后续命中转盘中心的炮弹直接结算到车体。
 * - 耐久度随探测器特异性可调（DetectorSpecifics.maxHp / defense / hitRadius），缺省取上述基准值。
 *
 * 【四、按键系统与冷却（主动探测：按下去才能探测）】
 * - 探测器不是常开被动设备，而是转盘上的主动技能：默认按键 'KeyF'（spec.keyBinding；与既有 WASD / 方向键、
 *   Space 开火、R 重置、P 暂停不冲突），按住才探测，松开即停止并进入冷却。
 * - 触发状态机（DetectorState.phase）：
 *     ready 待机 ──（按下沿：held 由 false → true）──▶ active 探测中
 *     active 探测中 ──（松开按键 或 达到最长持续探测时间 maxActiveTime）──▶ cooldown 冷却中
 *     cooldown 冷却中 ──（cooldownLeft 归零）──▶ ready 待机（必须松开再按才会再次激活）
 *   · 只有 active 阶段才会扫描 / 发射圆波并刷新接触；ready / cooldown 阶段不产生任何新接触，
 *     已有接触仍按记忆时间（红外 0.5s / 雷达 2.0s）自然过期；
 *   · 冷却期间按键无效；按住不放穿过冷却不会自动触发，必须出现新的按下沿（杜绝常开挂机）；
 *   · 激活瞬间：红外扫掠相位归零（光束从 −30° 边缘重新起扫）；雷达立即发射第一圈圆波（nextPulseAt = 激活时刻），
 *     之后仍按 1.0s 脉冲周期；完整按满雷达 2.5s 可拿到 3 圈圆波（0s / 1.0s / 2.0s）；
 *   · 冷却从「停止探测（松开或到点）」开始计时；按下沿在 dt ≤ 0 的帧不处理（只返回当前状态）。
 * - 平衡标定（最大占空比 = maxActiveTime / (maxActiveTime + cooldown)）：
 *     红外：2.0s 探测 / 3.0s 冷却 → 循环 5.0s，最大占空比 40.0%；
 *     雷达：2.5s 探测 / 4.5s 冷却 → 循环 7.0s，最大占空比 35.7%。
 *   - 红外窗口更短、冷却更短：它给的是扇区内实时精确坐标 + 方位（信息质量高，但方向性、无 IFF、更轻），
 *     5.0s 一个循环便于配合转盘指向反复点名；按住 2s 可持续跟踪目标位置 / 朝向，为开火或绕侧提供窗口。
 *   - 雷达窗口 2.5s 刚好够拿满 3 圈圆波、冷却 4.5s 更长：全向 + 敌我识别 + 电波穿透植被的概略圆点更泛用，
 *     因此用更长冷却把占空比压得比红外更低（35.7% < 40.0%），与其更重、更耗核心的平台代价一致。
 *   - 点按 vs 按住：短点一下（红外瞬间扫完整个扇区；雷达立即 1 圈圆波）冷却结束即可再点（红外 3s 后 / 雷达 4.5s 后），
 *     适合快速点名 / 单次 ping；按住则把同一轮信息吃满（红外持续跟踪 2s；雷达 3 圈圆波覆盖 2.5s），
 *     但下一次可用时间相应推后（5.0s / 7.0s）——用「可用频率」换「单次信息量」，两种用法各有取舍。
 *   - 接触记忆衔接：停止探测后已有接触不会立刻消失（红外保留 0.5s、雷达保留 2.0s = 2 个脉冲周期），
 *     所以雷达点按 1 圈也能让圆点在图上停留 2s；冷却期间旧接触过期后自动移除。
 *   - 与被打掉的叠加：被打掉后按键完全无效（phase 归 ready、无冷却、不扫描、不拦截炮弹）。
 *
 * 【五、平台代价（一点点质量 + 消耗核心，侦察换转盘转速与整车压重）】
 * - 探测器只有一点点质量：红外 0.08t、雷达 0.20t（约为最轻炮塔机枪塔 1.35t 的 6% / 15%）；
 *   并持续消耗核心功率：红外 0.010 PU、雷达 0.025 PU（约为中坦默认核心 0.733 PU 的 1.4% / 3.4%）——
 *   代价小但真实存在，且被打掉后全部卸除。
 * - 探测器与炮塔同口径压重并计入转盘惯量：J_det = kJt·I_fac·M_det（kJt = 0.8，与 traverse.ts 一致）；
 *   整车总重同样 +M_det（整合层按炮塔压重同一口径累加）。
 * - 探测器消耗的核心功率从「分给转盘的全部炮塔输入功率」中扣除：
 *     P_in = Σ power_i（PU），P_in' = max(0, P_in − powerDraw)，各炮塔按原功率占比等比例缩减；
 *   再走既有平台方向机公式（traverse.ts 的 evaluateTurretPlatform，探测器自身驱动功率为 0、只加惯量）。
 * - 标定（四类底盘默认蓝图，无额外配重；转盘最大转速 °/s）：
 *     底盘        基准      装红外               装雷达
 *     装甲车      96.33     88.76（−7.86%）      77.99（−19.05%）
 *     轻坦        90.85     86.03（−5.30%）      78.91（−13.14%）
 *     中坦       100.09     98.01（−2.08%）      94.79（−5.30%）
 *     重坦        55.42     54.62（−1.45%）      53.38（−3.70%）
 *   - 红外：M=0.08t、I_fac=1.0（J_det=0.064）、功耗 0.010 PU；
 *     它需要转动转盘把扇区指向目标，所以更轻——小底盘只损失 5%–8% 转速，扫掠指向依然灵活。
 *   - 雷达：M=0.20t、I_fac=1.05（J_det=0.168）、功耗 0.025 PU；
 *     它全向工作、不需要转盘对准，转盘变慢与「原地全向警戒」的用法不冲突，但更重更耗电，作为信息质量的平衡。
 *   - 小底盘核心功率低、炮塔轻，装探测器代价更大；中/重坦几乎无感——与项目「小底盘动力紧张」的既有生态一致。
 *   - 空转盘（未装任何炮塔）没有方向机驱动功率：转盘不能主动回转，红外扇区固定朝前，雷达仍可全向工作。
 *
 * 【六、平衡对照与反制】
 * - 覆盖面积：红外扇区 = θ_half·R² = (π/6)×80² ≈ 3351 格²；
 *   雷达圆 = π×60² ≈ 11310 格²（≈ 3.4 倍），但雷达给的是 2–3.3 格误差 + 最多 1s 滞后的圆点，
 *   红外给的是 0 误差的实时精确坐标 + 目标朝向。
 * - 与既有尺度：基础屏幕视野 16–26 格（深雪 ×0.55 ≈ 8.8 格）；武器有效射程 8 / 13 / 14 / 19 格；
 *   基地炮塔射界 16 / 11 格。红外 80 格 ≈ 4.2× 标准炮射程、雷达 60 格 ≈ 3.2× 标准炮射程：
 *   两者都是「战略预警 / 态势」尺度，而不是「直接火控」尺度，不替代屏幕视野与瞄准。
 * - 反红外：拉出 80 格；绕到转盘朝向 ±30° 之外（重坦转盘慢，绕侧更有效）；躲进草丛（隐蔽）或灌木 / 树林 / 墙体后；
 *   混在扫描区里的友军也会被显示成同一类未知接触。
 * - 反雷达：躲进实体墙体后（电波被挡）；保持 60 格之外；利用圆点误差与 1.0s 脉冲间隔机动——
 *   雷达只知道“大概在这片”，标准炮 ±0.2° 散布、19 格有效射程仍需目视 / 瞄准确认。
 * - 组队协同（预留）：每块转盘二选一，但同队不同坦克可分别装红外与雷达——
 *   雷达车先给全向敌我分类圆点，红外车再把转盘指向该方向给出精确位置与方位（雷达发现 → 红外确认）。
 * - 反探测器：探测器 HP 很低（60 / 100）且就在转盘中心——标准炮 / 重炮 1 发、轻炮 1–2 发、机枪 3–5 发即可打掉；
 *   打掉后对方立刻失去该方向的态势感知，同时探测器不再消耗对方核心、不再压重（对方转盘反而略微回速）——
 *   用火力换掉对方的情报，是「打掉探测器」这条反制路线的价值。
 *
 * 【七、地图 / 小地图渲染口径（只定义数据语义，不含美术）】
 * - DetectorContact 已是可直接绘制的世界坐标（格）+ 语义字段：
 *   · 红外（approx=false, errorRadius=0, iff='unknown'）：在 (x,y) 画精确标记，按 targetHeading 画朝向箭头（方位），
 *     也可用 azimuth 从探测器位置连测向线；所有接触同一套样式，不按敌我分色。
 *   · 雷达（approx=true, errorRadius>0, iff='friendly' | 'enemy' | 'neutral'）：在 (x,y) 画圆点，
 *     enemy / friendly / neutral（星 = 中立资源）分色（或只显示 enemy）；
 *     errorRadius 可作为圆点外的误差圈。
 *   · 接触在 expiresAt 之前有效（红外 0.5s；雷达 2.0s = 2 个脉冲周期），超时自动从状态中移除。
 * - DetectorContact.targetClass 区分 vehicle / star / base：
 *   地图可给星接触画资源标记、给基地画战略标记，
 *   蓄力火控（./chargeLock.ts）只消费 vehicle 接触。
 * - 本模块不关心小地图是否存在，也不实现任何 Canvas 绘制。
 *
 * 【八、特异性与耦合（与炮塔—底盘连接同一套设计）】
 * - 探测器特异性 DetectorSpecifics / resolveDetectorSpec / DETECTOR_PRESETS 见 ./detectorSpec.ts
 *   （对应炮台的 TurretSpecifics / resolveTurretSpec / TURRET_PRESETS）：表达探测器需要让底盘 / 桥接层知道的全部属性——
 *   mass、inertiaFactor、powerDraw、mountType、maxHp / defense / hitRadius 与红外 / 雷达各自的探测参数；
 *   未给出的字段按种类默认值补齐。
 * - 底盘 ↔ 转盘探测器专属桥接 connectChassisDetector 见 ../bridge/chassisDetectorBridge.ts
 *   （对应炮塔的 connectChassisTurrets）：负责座圈匹配校验（DETECTOR_MOUNT_MISMATCH）、质量压到整车总重并重算底盘机动、
 *   惯量与核心功耗并入转盘方向机并同步缩减各炮塔有效功率、汇总问题与对比指标。
 * - 完整单位组装（src/unit/assembly.ts）的 UnitBlueprint.detector 走同一桥接，
 *   AssembledUnit.detector / summary.detectorMass / summary.detectorPowerDraw / platform / slots 全部反映探测器耦合结果。
 *
 * 【九、模块边界与后续接入】
 * - 属于炮台模块（src/turret/）：不 import '../chassis/*' 或 '../bridge/*'，无 DOM / Canvas / Audio，可在 Node 直接测试；
 *   只依赖 ./spec、./traverse、./detectorSpec、../mapModel、../mapTerrain 与 ../weapons/formulas、../weapons/types 的纯数据 / 纯公式。
 * - 整合层接入口径（本次不改 GameSim / GameApp）：
 *   转盘中心世界坐标 = 车体中心 (sim.x, sim.y)（四类底盘的转盘回转中心都在车体中心）；
 *   转盘朝向 = 平台转角（sim.turrets[0]?.angle ?? sim.hullAngle）；ownerSide = 坦克阵营；
 *   把场上坦克投影成 DetectorTarget[]，每帧调用 stepDetector 并把返回的 contacts 交给大地图 / 小地图层即可。
 *   炮弹命中：在弹道命中阶段（墙体 / 基地 / 车体之前或一并）用 resolveDetectorShellHit 检测是否先命中转盘上的探测器，
 *   命中则调用 applyWeaponHitToDetector 结算并把该发炮弹消耗在探测器上；被打掉后按 detectorOperationalSpec 回退平台负载。
 *
 * 【十、星目标与蓄力锁定联动（模块外接入口径）】
 * - 星道具是中立探测目标：整合层把场上星投影为
 *   DetectorTarget{ category:'star' }（不需要 side）。
 *   红外扫到星 → targetClass='star'、iff='unknown'（与车辆同一套未知接触样式）；
 *   雷达扫到星 → targetClass='star'、iff='neutral'（星无 IFF 应答器，不能分敌我）。
 *   星不移动、不阻挡弹道；探测到星只提供“资源点位置 / 是否仍存在”的态势信息，
 *   不产生任何战斗数值收益。
 * - 星位在四角、离双方出生点远：红外 80 格 / 雷达 60 格的战略探测尺度
 *   决定它通常在接近角落时才能探到，
 *   属于“深入星区前的路线侦察”，而不是开局全图透视。
 * - 蓄力锁定：蓄力期间（GameSim TankRuntime.chargeActive）若探测器存在新鲜车辆接触，
 *   火控可把蓄力瞄准点切到接触位置（见 ./chargeLock.ts 的 selectChargeLock）：
 *     · 红外：精确接触，但无 IFF → 只按“车辆接触”锁定
 *       （团队模式可能锁到友军车辆，是既有设计代价）；
 *     · 雷达：iff='enemy' 才锁，坐标是量化圆点
 *       （2.0–3.3 格误差 + ≤1 个脉冲周期滞后），只能“朝那个方向打”；
 *     · 星 / 基地接触永远不参与蓄力锁定；
 *     · 锁定不改变武器参数，平台仍按自身方向机转速转向，不做瞬时锁头。
 */

import {
  buildVisionOccluders,
  getTerrainAtPoint,
  raycastBulletWallDistance,
  raycastVisionDistance,
  segmentCircleT,
  type MapState,
  type MapWall,
  type TerrainShape,
  type VisionOccluderCache,
  type WallOwnerSide,
} from '../mapModel';
import { getTerrainSpec } from '../mapTerrain';
import { evaluateHit, evaluateKill } from '../weapons/formulas';
import type { HitResult, KillEvaluation, WeaponSpec } from '../weapons/types';
import type { TurretSpecifics } from './spec';
import {
  evaluateTurretPlatform,
  turretTurnInertia,
  type PlatformTurretDrive,
  type TurretPlatformTraverseEvaluation,
} from './traverse';

/* ───────────────────────── 类型 ───────────────────────── */

/** 探测器种类：红外 / 雷达 */
export type DetectorKind = 'infrared' | 'radar';

/**
 * 探测目标类别：
 * - vehicle：坦克等战斗车辆（蓄力锁定的唯一合法目标）；
 * - star：地图上的星道具（中立资源，不参与蓄力锁定）；
 * - base：基地核心（战略目标，不参与蓄力锁定）。
 */
export type DetectorTargetClass = 'vehicle' | 'star' | 'base';

/**
 * 接触的敌我识别结果：
 * - unknown = 不区分敌我（红外，所有车辆同口径）；
 * - friendly / enemy = 可区分（雷达 IFF）；
 * - neutral = 无 IFF 应答的中立目标（雷达扫描到的星道具；星不属于任何阵营）。
 */
export type ContactIff = 'unknown' | 'friendly' | 'enemy' | 'neutral';

/** 按键触发阶段：ready 待机（可按） / active 探测中（按住） / cooldown 冷却中（按键无效） */
export type DetectorPhase = 'ready' | 'active' | 'cooldown';

/** 两种探测器共享的通用规格（平台代价与安装约束） */
export interface DetectorCommonSpec {
  readonly id: string;
  readonly kind: DetectorKind;
  readonly name: string;
  /** 探测器自身质量（吨）：压在炮台转盘上，与炮塔同口径计入转盘惯量与整车压重 */
  readonly mass: number;
  /** 转盘惯量系数 I_fac：J_det = kJt · I_fac · M_det（与炮塔共用 kJt = 0.8） */
  readonly inertiaFactor: number;
  /** 核心功耗（PU）：持续消耗核心功率，从分给炮台转盘的输入功率中扣除，按各炮塔功率占比等比例缩减 */
  readonly powerDraw: number;
  /** 探测器在转盘上的挂载座圈类型（默认 'universal'）：与底盘挂载座的匹配规则同炮塔座圈 */
  readonly mountType: string;
  /** 独立耐久度上限（HP）：被敌方炮弹命中按武器公式扣减，归零即被击毁（打掉） */
  readonly maxHp: number;
  /** 抗穿防御值 DEF（与武器穿深、坦克防御同尺度）：外露电子 / 光学器件，防御很低 */
  readonly defense: number;
  /** 受弹判定半径（格）：以转盘中心（车体中心）为圆心的独立受弹圆；被打掉后不再拦截炮弹 */
  readonly hitRadius: number;
  /** 探测距离（格）：从转盘中心到目标的直线距离上限 */
  readonly range: number;
  /** 接触记忆时间（秒）：最后一次被探测到后接触在图上保留的时长 */
  readonly contactHold: number;
  /** 是否具备敌我识别（IFF） */
  readonly hasIff: boolean;
  /** 探测按键绑定（KeyboardEvent.code 风格，默认 'KeyF'）：按下去才探测，按住持续、松开停止 */
  readonly keyBinding: string;
  /** 单次按下最长持续探测时间（秒）：红外 2.0s / 雷达 2.5s；按住到点自动停止并进入冷却 */
  readonly maxActiveTime: number;
  /** 停止探测后的冷却时间（秒）：红外 3.0s / 雷达 4.5s；冷却期间按键无效，归零后需松开再按 */
  readonly cooldown: number;
}

/** 红外探测器规格：转盘朝向正前方的往复扫掠扇区，精确位置 + 方位，不区分敌我 */
export interface InfraredDetectorSpec extends DetectorCommonSpec {
  readonly kind: 'infrared';
  /** 扫描扇区半角（度）：以转盘朝向为中线，左右各扫这么多度（视场 = 2 × 半角） */
  readonly halfAngleDeg: number;
  /** 光束往复扫掠速度（格/秒）：等于光速 c */
  readonly sweepSpeed: number;
  readonly hasIff: false;
}

/** 雷达探测器规格：360° 圆波脉冲辐射，极坐标量化圆点，带敌我识别 */
export interface RadarDetectorSpec extends DetectorCommonSpec {
  readonly kind: 'radar';
  /** 圆波脉冲间隔（秒）：每隔这么久发射一圈新圆波 */
  readonly pulseInterval: number;
  /** 圆波辐射速度（格/秒）：等于光速 c */
  readonly waveSpeed: number;
  /** 距离量化步长（格）：圆点距离按该步长取整（概略位置） */
  readonly rangeStep: number;
  /** 方位量化步长（度）：圆点方位按该步长取整 */
  readonly azimuthStepDeg: number;
  readonly hasIff: true;
}

export type DetectorSpec = InfraredDetectorSpec | RadarDetectorSpec;

/** 探测目标（由整合层把场上坦克 / 星道具 / 基地投影成纯数据传入） */
export interface DetectorTarget {
  readonly id: string;
  /** 目标类别（缺省 'vehicle'）：车辆 / 星道具 / 基地核心；蓄力锁定只使用车辆 */
  readonly category?: DetectorTargetClass;
  /** 阵营标识（与 DetectorPlatform.ownerSide 比较得到雷达 IFF）；星等中立目标可省略，雷达按 neutral 输出 */
  readonly side?: WallOwnerSide;
  readonly x: number;
  readonly y: number;
  /** 目标车体朝向（弧度）：红外接触用于显示目标方位 */
  readonly heading: number;
  /** 目标炮台 / 转盘朝向（弧度，可选）：红外接触一并给出 */
  readonly turretHeading?: number;
  readonly alive: boolean;
}

/** 探测器所在的炮台转盘（探测原点与朝向都随转盘） */
export interface DetectorPlatform {
  /** 转盘回转中心世界坐标（格）：四类底盘的转盘中心都在车体中心 */
  readonly x: number;
  readonly y: number;
  /** 转盘朝向（弧度）：红外扫描扇区的中线，随转盘与炮塔一起转动 */
  readonly angle: number;
  /** 转盘所属阵营（决定己方基地城墙不遮挡、雷达 IFF 判定） */
  readonly ownerSide: WallOwnerSide;
}

/** 接触公共字段（地图 / 小地图可直接按这些字段绘制标记） */
export interface DetectorContactBase {
  readonly detectorId: string;
  readonly kind: DetectorKind;
  /** 不透明航迹编号（按探测器内部顺序生成，不含目标 id / 阵营，避免泄露敌我） */
  readonly trackId: string;
  /** 目标类别：车辆 / 星道具 / 基地核心（只给类别，不泄露目标 id / 阵营） */
  readonly targetClass: DetectorTargetClass;
  /** 地图标记坐标（格）：红外 = 目标真实坐标；雷达 = 极坐标量化后的圆点位置 */
  readonly x: number;
  readonly y: number;
  /** 从转盘中心指向接触标记的方位角（弧度，(−π, π]） */
  readonly azimuth: number;
  /** 转盘中心到接触标记的距离（格）：红外 = 真实距离；雷达 = 量化距离 */
  readonly distance: number;
  /** 位置误差半径（格）：红外 0；雷达随距离增大（约 2.0–3.3 格） */
  readonly errorRadius: number;
  /** 是否为概略位置（圆点）：红外 false，雷达 true */
  readonly approx: boolean;
  /** 敌我识别结果：红外恒为 unknown（不区分敌我）；雷达为 friendly / enemy */
  readonly iff: ContactIff;
  /** 首次被该探测器发现的时间（秒） */
  readonly firstDetectedAt: number;
  /** 最近一次被探测到的时间（秒，光速传播口径：光束扫到 / 圆波到达的时刻） */
  readonly detectedAt: number;
  /** 接触过期时间（秒）：超过后从地图上消失 */
  readonly expiresAt: number;
}

/** 红外接触：精确位置 + 目标方位，不区分敌我 */
export interface InfraredContact extends DetectorContactBase {
  readonly kind: 'infrared';
  readonly iff: 'unknown';
  readonly approx: false;
  readonly errorRadius: 0;
  /** 目标车体朝向（弧度）——红外给出的“方位” */
  readonly targetHeading: number;
  /** 目标炮台 / 转盘朝向（弧度）；目标未提供时为 null */
  readonly targetTurretHeading: number | null;
}

/** 雷达接触：量化圆点 + 敌我识别（neutral = 无 IFF 应答的星道具等中立目标） */
export interface RadarContact extends DetectorContactBase {
  readonly kind: 'radar';
  readonly iff: 'friendly' | 'enemy' | 'neutral';
  readonly approx: true;
  /** 该圆点来自第几次脉冲 */
  readonly pulseIndex: number;
  readonly errorRadius: number;
}

export type DetectorContact = InfraredContact | RadarContact;

/** 红外当前光束状态（供预览 / 地图层绘制扫掠，不参与判定） */
export interface InfraredBeamState {
  /** 当前扫掠相位 [0,1)：0 在 −half 边缘，0.5 在 +half 边缘，1 回到 −half */
  readonly sweepPhase: number;
  /** 当前光束世界方位角（弧度） */
  readonly angle: number;
  /** 扫描扇区中线（= 转盘朝向，弧度） */
  readonly centerAngle: number;
  readonly halfAngleDeg: number;
  readonly range: number;
  /** 扫掠方向：+1 正从 −half 扫向 +half；−1 正从 +half 扫回 −half */
  readonly direction: 1 | -1;
}

/** 雷达最近一圈圆波状态（供预览 / 地图层绘制圆波，不参与判定） */
export interface RadarWaveState {
  readonly pulseIndex: number;
  /** 该圈圆波的发射时刻（秒） */
  readonly emittedAt: number;
  /** 当前波前半径（格）= min(range, (time − emittedAt) · speed) */
  readonly radius: number;
  readonly maxRange: number;
  readonly speed: number;
}

/** 单步探测输出帧：当前有效接触 + 扫描形态状态 */
export interface DetectorFrame {
  readonly kind: DetectorKind;
  readonly detectorId: string;
  /** 步进结束时的仿真时钟（秒） */
  readonly time: number;
  /** 当前有效接触（按航迹号升序） */
  readonly contacts: readonly DetectorContact[];
  /** 红外：当前光束（仅 active 阶段有值）；雷达：null */
  readonly beam: InfraredBeamState | null;
  /** 雷达：最近一圈圆波（仅 active 阶段有值）；红外：null */
  readonly wave: RadarWaveState | null;
  /** 按键触发阶段：ready 待机 / active 探测中 / cooldown 冷却中 */
  readonly phase: DetectorPhase;
  /** 本次激活剩余可探测时间（秒；仅 active 阶段 > 0） */
  readonly activeLeft: number;
  /** 剩余冷却时间（秒；仅 cooldown 阶段 > 0） */
  readonly cooldownLeft: number;
}

/** 探测器内部航迹记录（整合层不应读取 targetId，对外只暴露 contact） */
export interface DetectorTrack {
  readonly trackNumber: number;
  readonly targetId: string;
  readonly firstDetectedAt: number;
  contact: DetectorContact;
}

export interface InfraredDetectorState {
  readonly kind: 'infrared';
  /** 仿真时钟（秒） */
  time: number;
  /** 当前耐久度（HP）：归零即被击毁（打掉） */
  hp: number;
  /** 耐久度上限（HP） */
  readonly maxHp: number;
  /** 是否已被打掉：为 true 时停止探测、接触清空，并从转盘上脱落（质量 / 惯量 / 核心功耗一并卸除） */
  destroyed: boolean;
  /** 按键触发阶段 */
  phase: DetectorPhase;
  /** 本次激活剩余可探测时间（秒；仅 active 阶段 > 0） */
  activeLeft: number;
  /** 剩余冷却时间（秒；仅 cooldown 阶段 > 0） */
  cooldownLeft: number;
  /** 上一仿真步按键是否处于按下状态（用于检测按下沿：冷却结束后必须松开再按） */
  keyHeld: boolean;
  /** 光束扫掠相位 [0,1) */
  sweepPhase: number;
  nextTrackNumber: number;
  readonly tracks: Map<string, DetectorTrack>;
}

/** 雷达圆波尚未到达目标的待定回波（仅当步长小于光速传播时间时才会暂存，≤ 2×10⁻⁷ s 内必然结算） */
export interface RadarPendingHit {
  readonly targetId: string;
  readonly arrival: number;
  readonly approx: RadarApproxPosition;
  readonly iff: 'friendly' | 'enemy' | 'neutral';
  readonly targetClass: DetectorTargetClass;
  readonly pulseIndex: number;
}

export interface RadarDetectorState {
  readonly kind: 'radar';
  /** 仿真时钟（秒） */
  time: number;
  /** 当前耐久度（HP）：归零即被击毁（打掉） */
  hp: number;
  /** 耐久度上限（HP） */
  readonly maxHp: number;
  /** 是否已被打掉：为 true 时停止探测、接触清空，并从转盘上脱落（质量 / 惯量 / 核心功耗一并卸除） */
  destroyed: boolean;
  /** 按键触发阶段 */
  phase: DetectorPhase;
  /** 本次激活剩余可探测时间（秒；仅 active 阶段 > 0） */
  activeLeft: number;
  /** 剩余冷却时间（秒；仅 cooldown 阶段 > 0） */
  cooldownLeft: number;
  /** 上一仿真步按键是否处于按下状态（用于检测按下沿：冷却结束后必须松开再按） */
  keyHeld: boolean;
  /** 已发射的圆波脉冲总数 */
  pulseIndex: number;
  /** 下一次脉冲的发射时刻（秒） */
  nextPulseAt: number;
  /** 最近一次脉冲的发射时刻（秒）；尚未发射为 null */
  lastPulseAt: number | null;
  /** 最近一圈圆波的当前波前半径（格） */
  waveRadius: number;
  nextTrackNumber: number;
  readonly tracks: Map<string, DetectorTrack>;
  /** 已发射但圆波波前尚未到达目标的待定回波 */
  readonly pending: RadarPendingHit[];
}

export type DetectorState = InfraredDetectorState | RadarDetectorState;

/** 炮弹线段命中探测器受弹圆的结果 */
export interface DetectorShellHit {
  /** 命中点在线段上的参数 t ∈ [0, 1] */
  readonly t: number;
  readonly x: number;
  readonly y: number;
}

/** 探测器受到纯伤害后的结算结果（用于殉爆等非武器直击伤害） */
export interface DetectorDamageOutcome {
  readonly hpBefore: number;
  readonly hpAfter: number;
  readonly damageTaken: number;
  /** 本次伤害是否首次把探测器打到 0（为 true 时探测器被打掉） */
  readonly destroyedNow: boolean;
  /** 结算后探测器是否已被打掉 */
  readonly destroyed: boolean;
}

/** 武器命中探测器的完整结算结果（含穿透 / 距离衰减明细，与打坦克 / 基地 / 墙同口径） */
export interface DetectorWeaponHitOutcome extends DetectorDamageOutcome {
  readonly hit: HitResult;
}

/* ───────────────────────── 常量与规格 ───────────────────────── */

/** 光速（格/秒）：1 格按 1 m 计；红外光束尖端与雷达圆波波前都以该速度传播 */
export const DETECTOR_LIGHT_SPEED = 3e8;

/** 每块炮台转盘最多可加装的探测器数量（红外 / 雷达二选一，不能同时安装） */
export const PLATFORM_DETECTOR_CAPACITY = 1;

/** 探测器默认按键绑定（KeyboardEvent.code 风格；默认 F，与既有 WASD / 方向键、Space、R、P 不冲突，可在操控方案中改键） */
export const DETECTOR_DEFAULT_KEY_BINDING = 'KeyF';

/** 探测器受弹半径上限（格）：不得超过坦克车体命中判定半径 0.85 格（HIT_RADIUS），否则会拦截本该擦过车体的炮弹 */
export const DETECTOR_HIT_RADIUS_LIMIT = 0.85;

/** 探测器种类顺序：红外 → 雷达 */
export const DETECTOR_KINDS: readonly DetectorKind[] = ['infrared', 'radar'];

/**
 * 红外探测器规格：
 * - 转盘朝向 ±30° 扇区、80 格、光速往复扫掠（跑来回），精确位置 + 方位，无 IFF；
 * - 一点点质量 + 消耗核心：0.08t / I_fac 1.0 / 0.010 PU；接触记忆 0.5s；
 * - 独立耐久：HP 60 / DEF 40 / 受弹半径 0.28 格（小而脆，机枪 3 发、轻炮 1 发即可打掉）；
 * - 按键：'KeyF' 按住探测，最长 2.0s，冷却 3.0s（循环 5.0s，最大占空比 40%）。
 */
export const INFRARED_DETECTOR_SPEC: InfraredDetectorSpec = Object.freeze({
  id: 'infrared-detector',
  kind: 'infrared',
  name: '红外探测器',
  mass: 0.08,
  inertiaFactor: 1.0,
  powerDraw: 0.01,
  mountType: 'universal',
  maxHp: 60,
  defense: 40,
  hitRadius: 0.28,
  range: 80,
  halfAngleDeg: 30,
  sweepSpeed: DETECTOR_LIGHT_SPEED,
  contactHold: 0.5,
  hasIff: false,
  keyBinding: DETECTOR_DEFAULT_KEY_BINDING,
  maxActiveTime: 2.0,
  cooldown: 3.0,
});

/**
 * 雷达探测器规格：
 * - 360° 圆波脉冲辐射（周期 1.0s、光速膨胀到 60 格），极坐标量化圆点（距离 4 格 / 方位 5°），带 IFF；
 * - 一点点质量 + 消耗核心：0.20t / I_fac 1.05 / 0.025 PU；接触记忆 2.0s（= 2 个脉冲周期）；
 * - 独立耐久：HP 100 / DEF 40 / 受弹半径 0.36 格（更大更耐打但更容易被命中：机枪 5 发、轻炮 2 发打掉）；
 * - 按键：'KeyF' 按住探测，最长 2.5s（激活瞬间立即 1 圈圆波，按满共 3 圈），冷却 4.5s（循环 7.0s，最大占空比 35.7%）。
 */
export const RADAR_DETECTOR_SPEC: RadarDetectorSpec = Object.freeze({
  id: 'radar-detector',
  kind: 'radar',
  name: '雷达探测器',
  mass: 0.2,
  inertiaFactor: 1.05,
  powerDraw: 0.025,
  mountType: 'universal',
  maxHp: 100,
  defense: 40,
  hitRadius: 0.36,
  range: 60,
  pulseInterval: 1.0,
  waveSpeed: DETECTOR_LIGHT_SPEED,
  rangeStep: 4,
  azimuthStepDeg: 5,
  contactHold: 2.0,
  hasIff: true,
  keyBinding: DETECTOR_DEFAULT_KEY_BINDING,
  maxActiveTime: 2.5,
  cooldown: 4.5,
});

export const DETECTOR_SPECS: Readonly<Record<DetectorKind, DetectorSpec>> = Object.freeze({
  infrared: INFRARED_DETECTOR_SPEC,
  radar: RADAR_DETECTOR_SPEC,
});

/* ───────────────────────── 转盘平台代价 ───────────────────────── */

/** 探测器在转盘上的等效转动惯量 J_det = kJt · I_fac · M_det（与炮塔惯量同口径） */
export function detectorTurnInertia(spec: DetectorSpec): number {
  return turretTurnInertia({
    id: spec.id,
    mass: Math.max(0, Number.isFinite(spec.mass) ? spec.mass : 0),
    inertiaFactor: Math.max(0, Number.isFinite(spec.inertiaFactor) ? spec.inertiaFactor : 0),
  });
}

export interface PlatformDetectorEvaluation {
  /** 未装探测器时的平台方向机 */
  readonly base: TurretPlatformTraverseEvaluation;
  /** 加装探测器后的平台方向机（探测器只加惯量、不提供驱动功率） */
  readonly withDetector: TurretPlatformTraverseEvaluation;
  /** 探测器占用的转盘惯量 J_det */
  readonly detectorInertia: number;
  /** 探测器从转盘输入功率中扣除的功耗（PU） */
  readonly powerDraw: number;
  /** 扣除前分给转盘的全部炮塔输入功率 Σ power_i（PU） */
  readonly inputPower: number;
  /** 扣除后剩余的平台输入功率（PU） */
  readonly remainingInputPower: number;
  /** 平台最大转速变化率（withDetector.maxSpeed / base.maxSpeed − 1；负数 = 变慢） */
  readonly maxSpeedDelta: number;
  /** 平台最大转速变化（度/秒，负数 = 变慢） */
  readonly maxSpeedDeltaDeg: number;
}

/**
 * 评估「炮台转盘 + 探测器」的平台方向机指标：
 * - 探测器功耗 powerDraw 先从平台输入功率 Σ power_i 中扣除，剩余功率按各炮塔原功率占比等比例缩减；
 * - 探测器惯量 J_det 并入平台惯量（与炮塔惯量同口径），自身不提供驱动功率；
 * - 随后完全复用既有平台公式 evaluateTurretPlatform（单炮塔时与车载单炮塔完全等价）。
 * detector 传 null 时 withDetector 与 base 完全一致。
 */
export function evaluatePlatformWithDetector(
  turrets: readonly PlatformTurretDrive[],
  detector: DetectorSpec | null,
): PlatformDetectorEvaluation {
  const base = evaluateTurretPlatform(turrets);
  const inputPower = turrets.reduce(
    (sum, t) => sum + Math.max(0, Number.isFinite(t.power) ? t.power : 0),
    0,
  );
  if (!detector) {
    return {
      base,
      withDetector: base,
      detectorInertia: 0,
      powerDraw: 0,
      inputPower,
      remainingInputPower: inputPower,
      maxSpeedDelta: 0,
      maxSpeedDeltaDeg: 0,
    };
  }

  const powerDraw = Math.max(0, Number.isFinite(detector.powerDraw) ? detector.powerDraw : 0);
  const remainingInputPower = Math.max(0, inputPower - powerDraw);
  const scale = inputPower > 0 ? remainingInputPower / inputPower : 0;
  const detectorInertia = detectorTurnInertia(detector);
  // 探测器作为“只加惯量、不出力”的负载并入平台：驱动效率 / 倍率均为 0 → 驱动功率 0
  const detectorLoad: TurretSpecifics = {
    id: detector.id,
    name: detector.name,
    mass: Math.max(0, Number.isFinite(detector.mass) ? detector.mass : 0),
    inertiaFactor: Math.max(0, Number.isFinite(detector.inertiaFactor) ? detector.inertiaFactor : 0),
    traverseEfficiency: 0,
    traverseFactor: 0,
  };
  const withDetector = evaluateTurretPlatform([
    ...turrets.map((t) => ({ power: Math.max(0, t.power) * scale, spec: t.spec })),
    { power: 0, spec: detectorLoad },
  ]);
  const maxSpeedDelta = base.maxSpeed > 0 ? withDetector.maxSpeed / base.maxSpeed - 1 : 0;
  return {
    base,
    withDetector,
    detectorInertia,
    powerDraw,
    inputPower,
    remainingInputPower,
    maxSpeedDelta,
    maxSpeedDeltaDeg: withDetector.maxSpeedDeg - base.maxSpeedDeg,
  };
}

/** 探测器安装校验问题 */
export interface DetectorMountIssue {
  readonly code: 'DETECTOR_SLOT_EXCEEDED';
  readonly message: string;
}

/** 校验某块转盘上的探测器列表：每块转盘最多 1 具（红外 / 雷达二选一） */
export function validatePlatformDetectors(detectors: readonly DetectorSpec[]): DetectorMountIssue[] {
  const issues: DetectorMountIssue[] = [];
  if (detectors.length > PLATFORM_DETECTOR_CAPACITY) {
    issues.push({
      code: 'DETECTOR_SLOT_EXCEEDED',
      message: `每块炮台转盘最多加装 ${PLATFORM_DETECTOR_CAPACITY} 具探测器（当前 ${detectors.length} 具）：红外与雷达二选一，不能同时安装`,
    });
  }
  return issues;
}

/* ───────────────────────── 独立耐久度、受弹与击毁 ───────────────────────── */

/** 探测器当前是否可用（未被击毁且 HP > 0） */
export function isDetectorOperational(state: DetectorState): boolean {
  return !state.destroyed && state.hp > 0;
}

/**
 * 运行时有效探测器规格：
 * - 完好 → 返回 spec（质量 / 惯量 / 核心功耗继续压在转盘与整车上）；
 * - 已被打掉 → 返回 null：从转盘上脱落，evaluatePlatformWithDetector(drives, null) 即回到未装探测器的基准指标，
 *   整车压重相应减去 spec.mass，且不再消耗核心功率。
 */
export function detectorOperationalSpec(state: DetectorState, spec: DetectorSpec): DetectorSpec | null {
  return isDetectorOperational(state) ? spec : null;
}

/** 武器对探测器的单发命中结算（复用武器域 evaluateHit：穿深、距离衰减、未击穿门槛与打坦克 / 基地 / 墙完全一致） */
export function evaluateWeaponAgainstDetector(
  weapon: WeaponSpec,
  spec: DetectorSpec,
  distance = 0,
): HitResult {
  return evaluateHit(weapon, spec.defense, { distance });
}

/** 某武器在指定距离打掉探测器所需的命中发数与耗时（复用武器域 evaluateKill） */
export function detectorKillEvaluation(
  weapon: WeaponSpec,
  spec: DetectorSpec,
  distance = 0,
): KillEvaluation {
  return evaluateKill(weapon, spec.defense, { distance, targetHp: spec.maxHp });
}

/** 对探测器施加已结算过的纯伤害（用于殉爆等非武器直击伤害），返回扣血与击毁结果 */
export function applyDetectorDamage(state: DetectorState, rawDamage: number): DetectorDamageOutcome {
  const hpBefore = state.hp;
  if (state.destroyed || hpBefore <= 0) {
    state.hp = Math.max(0, state.hp);
    state.destroyed = true;
    return { hpBefore, hpAfter: state.hp, damageTaken: 0, destroyedNow: false, destroyed: true };
  }
  const dmg = Math.max(0, Number.isFinite(rawDamage) ? rawDamage : 0);
  const hpAfter = Math.max(0, hpBefore - dmg);
  const damageTaken = hpBefore - hpAfter;
  state.hp = hpAfter;

  let destroyedNow = false;
  if (hpAfter <= 0) {
    state.hp = 0;
    state.destroyed = true;
    destroyedNow = true;
    // 被打掉：立即停止探测，清空全部接触 / 待定回波，按键失效（归 ready、无冷却）
    state.phase = 'ready';
    state.activeLeft = 0;
    state.cooldownLeft = 0;
    state.tracks.clear();
    if (state.kind === 'radar') state.pending.length = 0;
  }
  return { hpBefore, hpAfter: state.hp, damageTaken, destroyedNow, destroyed: state.destroyed };
}

/** 用一把武器（纯数值规格）在指定直线距离命中探测器：按探测器 DEF 走 evaluateHit 后扣血 / 击毁 */
export function applyWeaponHitToDetector(
  state: DetectorState,
  spec: DetectorSpec,
  weapon: WeaponSpec,
  distance = 0,
): DetectorWeaponHitOutcome {
  const hit = evaluateWeaponAgainstDetector(weapon, spec, distance);
  const outcome = applyDetectorDamage(state, hit.damage);
  return { ...outcome, hit };
}

/**
 * 炮弹线段（上一帧位置 → 本帧位置）与探测器受弹圆的首次相交参数 t ∈ [0,1]：
 * - 受弹圆以转盘中心（车体中心）为圆心、spec.hitRadius 为半径；
 * - 探测器已被打掉（或 HP ≤ 0、受弹半径 ≤ 0）时返回 null：不再拦截炮弹。
 */
export function segmentDetectorT(
  platform: DetectorPlatform,
  spec: DetectorSpec,
  state: DetectorState,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number | null {
  if (!isDetectorOperational(state)) return null;
  const r = Math.max(0, Number.isFinite(spec.hitRadius) ? spec.hitRadius : 0);
  if (r <= 0) return null;
  return segmentCircleT(ax, ay, bx, by, platform.x, platform.y, r);
}

/** 炮弹线段命中探测器的位置结果；未命中 / 已被打掉返回 null */
export function resolveDetectorShellHit(
  platform: DetectorPlatform,
  spec: DetectorSpec,
  state: DetectorState,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): DetectorShellHit | null {
  const t = segmentDetectorT(platform, spec, state, ax, ay, bx, by);
  if (t === null) return null;
  return { t, x: ax + (bx - ax) * t, y: ay + (by - ay) * t };
}

/* ───────────────────────── 几何与量化 ───────────────────────── */

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** 归一化到 (−π, π] */
function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r <= -Math.PI) r += Math.PI * 2;
  return r;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function mod1(v: number): number {
  return ((v % 1) + 1) % 1;
}

/** 红外扫描扇区半角（弧度） */
export function infraredHalfAngleRad(spec: InfraredDetectorSpec): number {
  return degToRad(Math.max(0, spec.halfAngleDeg));
}

/**
 * 红外光束扫掠相位 → 相对转盘朝向的偏角（弧度，∈ [−half, +half]）。
 * 三角波：相位 0 在 −half 边缘 → 0.25 过中线 → 0.5 在 +half 边缘 → 0.75 过中线 → 1 回到 −half（跑来回）。
 */
export function irSweepOffset(phase: number, halfAngleRad: number): number {
  const p = mod1(phase);
  const u = p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
  return u * halfAngleRad;
}

/** 红外光束往返一周的弧长（格）：−half → +half → −half，等于 2 倍扇区弧长 */
export function irSweepRoundTripLength(spec: InfraredDetectorSpec): number {
  return 4 * Math.max(0, spec.range) * infraredHalfAngleRad(spec);
}

/** 红外光束往返一周的周期（秒）= 往返弧长 / 扫掠速度；扫掠速度等于光速 */
export function irSweepPeriod(spec: InfraredDetectorSpec): number {
  const speed = Math.max(1e-9, spec.sweepSpeed);
  return irSweepRoundTripLength(spec) / speed;
}

/** 红外光束世界方位角（弧度）：以转盘朝向为中线 + 扫掠偏角 */
export function irBeamAngle(
  platformAngle: number,
  spec: InfraredDetectorSpec,
  phase: number,
): number {
  return wrapAngle(platformAngle + irSweepOffset(phase, infraredHalfAngleRad(spec)));
}

/** 某点是否落在红外扫描扇区内（只做几何判定：距离 ≤ range 且与转盘朝向夹角 ≤ halfAngleDeg） */
export function isInInfraredSector(
  platform: DetectorPlatform,
  spec: InfraredDetectorSpec,
  x: number,
  y: number,
): boolean {
  const dx = x - platform.x;
  const dy = y - platform.y;
  const d = Math.hypot(dx, dy);
  if (d > spec.range + 1e-9) return false;
  if (d < 1e-9) return true;
  const delta = wrapAngle(Math.atan2(dy, dx) - platform.angle);
  return Math.abs(delta) <= infraredHalfAngleRad(spec) + 1e-12;
}

/**
 * 从当前扫掠相位 phase0 出发，光束第一次扫到偏角 delta（相对转盘朝向，∈ [−half, +half]）所需时间（秒）。
 * 上升半程（0→0.5）：offset = half·(4p − 1) → p = (u + 1)/4；
 * 下降半程（0.5→1）：offset = half·(3 − 4p) → p = (3 − u)/4（u = delta / half）。
 */
function irCrossingDelay(
  phase0: number,
  delta: number,
  halfAngleRad: number,
  period: number,
): number {
  if (halfAngleRad <= 0) return 0;
  const u = clamp(delta / halfAngleRad, -1, 1);
  const qRise = (u + 1) / 4;
  const qFall = (3 - u) / 4;
  let best = Number.POSITIVE_INFINITY;
  for (const q0 of [qRise, qFall]) {
    let q = q0;
    if (q < phase0 - 1e-12) q += 1;
    const dq = Math.max(0, q - phase0);
    if (dq < best) best = dq;
  }
  return best * period;
}

/**
 * 雷达 IFF 判定：
 * - 星道具是中立资源，不带 IFF 应答器 → 恒为 neutral（即使整合层误传了 side 也不会被分到敌我）；
 * - 其余目标按 target.side 与探测器阵营比较：同阵营 friendly、异阵营 enemy；
 * - 缺省 side 的目标（未标注阵营的中立物体）也按 neutral 处理，避免把未知物误判为敌军。
 */
function radarIffOf(target: DetectorTarget, ownerSide: WallOwnerSide): 'friendly' | 'enemy' | 'neutral' {
  if ((target.category ?? 'vehicle') === 'star') return 'neutral';
  if (target.side === undefined) return 'neutral';
  return target.side === ownerSide ? 'friendly' : 'enemy';
}

/** 雷达圆点的位置误差半径（格）：e(d) = √((Δr/2)² + (d·sin(Δθ/2))²)，随距离增大 */
export function radarErrorRadius(
  distance: number,
  spec: RadarDetectorSpec = RADAR_DETECTOR_SPEC,
): number {
  const d = Math.max(0, Number.isFinite(distance) ? distance : 0);
  const halfRangeBin = Math.max(0, spec.rangeStep) / 2;
  const halfAzimuth = degToRad(Math.max(0, spec.azimuthStepDeg)) / 2;
  return Math.hypot(halfRangeBin, d * Math.sin(halfAzimuth));
}

export interface RadarApproxPosition {
  /** 量化后的圆点坐标（格） */
  readonly x: number;
  readonly y: number;
  /** 量化后的方位角（弧度，(−π, π]） */
  readonly azimuth: number;
  /** 量化后的距离（格，rangeStep 的整数倍且 ≤ range） */
  readonly range: number;
  /** 位置误差半径（格） */
  readonly errorRadius: number;
}

/**
 * 雷达回波极坐标量化：距离按 rangeStep 取整、方位按 azimuthStepDeg 取整，圆点落在量化格中心。
 * 纯确定性（无随机数）：同一目标在同一位置得到同一个圆点；探测器 / 目标移动后量化格随之变化。
 */
export function radarApproxPosition(
  originX: number,
  originY: number,
  targetX: number,
  targetY: number,
  spec: RadarDetectorSpec = RADAR_DETECTOR_SPEC,
): RadarApproxPosition {
  const dx = targetX - originX;
  const dy = targetY - originY;
  const d = Math.hypot(dx, dy);
  const az = d > 1e-9 ? Math.atan2(dy, dx) : 0;
  const rStep = Math.max(1e-9, spec.rangeStep);
  const aStep = Math.max(1e-9, degToRad(spec.azimuthStepDeg));
  const range = clamp(Math.round(d / rStep) * rStep, 0, spec.range);
  const azimuth = wrapAngle(Math.round(az / aStep) * aStep);
  return {
    x: originX + Math.cos(azimuth) * range,
    y: originY + Math.sin(azimuth) * range,
    azimuth,
    range,
    errorRadius: radarErrorRadius(d, spec),
  };
}

/* ───────────────────────── 遮挡判定（与既有地图口径一致） ───────────────────────── */

interface OccluderCacheEntry {
  walls: readonly MapWall[];
  terrains: readonly TerrainShape[];
  bySide: Map<WallOwnerSide, VisionOccluderCache>;
}

/** 视线遮挡物缓存：同一地图对象（墙 / 地形数组未变）按阵营复用，避免每帧重建 */
const occluderCache = new WeakMap<MapState, OccluderCacheEntry>();

function visionOccludersFor(map: MapState, side: WallOwnerSide): VisionOccluderCache {
  let entry = occluderCache.get(map);
  if (!entry || entry.walls !== map.walls || entry.terrains !== map.terrains) {
    entry = { walls: map.walls, terrains: map.terrains, bySide: new Map() };
    occluderCache.set(map, entry);
  }
  let cache = entry.bySide.get(side);
  if (!cache) {
    cache = buildVisionOccluders(map, side);
    entry.bySide.set(side, cache);
  }
  return cache;
}

function isConcealedAt(map: MapState, x: number, y: number): boolean {
  return getTerrainSpec(getTerrainAtPoint(map, x, y)).visionMode === 'conceal';
}

/**
 * 红外视线判定（与既有视线同口径）：
 * - 墙体、地图边界、灌木、树林（visionMode='block'）阻挡；
 * - 目标位于草丛（visionMode='conceal'）内被隐蔽，不被探测；
 * - 己方基地城墙（ownerSide === 探测器阵营）不遮挡己方探测器，敌方基地城墙照常遮挡；
 * - map 为 null 表示开阔地（无遮挡），仅做目标存活判定。
 */
export function canInfraredSee(
  map: MapState | null,
  platform: DetectorPlatform,
  target: DetectorTarget,
): boolean {
  if (!target.alive) return false;
  if (!map) return true;
  if (isConcealedAt(map, target.x, target.y)) return false;
  const dx = target.x - platform.x;
  const dy = target.y - platform.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-9) return true;
  const az = Math.atan2(dy, dx);
  const occluders = visionOccludersFor(map, platform.ownerSide);
  return raycastVisionDistance(map, platform.x, platform.y, az, d, occluders) >= d - 1e-6;
}

/**
 * 雷达视线判定：
 * - 只有实体墙体与地图边界阻挡电波（复用弹道 / 墙体的同一套墙体口径）；
 * - 草丛、灌木、树林不阻挡（电波穿透植被）；
 * - 己方基地城墙（ownerSide === 探测器阵营）不遮挡己方雷达，敌方基地城墙照常遮挡；
 * - map 为 null 表示开阔地（无遮挡）。
 */
export function canRadarSee(
  map: MapState | null,
  platform: DetectorPlatform,
  target: DetectorTarget,
): boolean {
  if (!target.alive) return false;
  if (!map) return true;
  return (
    raycastBulletWallDistance(map, platform.x, platform.y, target.x, target.y, platform.ownerSide) ===
    null
  );
}

/* ───────────────────────── 运行时：状态步进 ───────────────────────── */

/** 创建探测器初始状态（满耐久、按键待机 ready；红外从 −half 边缘开始扫掠；雷达激活瞬间立即发射第一圈圆波） */
export function createDetectorState(spec: DetectorSpec): DetectorState {
  const maxHp = Math.max(0, Number.isFinite(spec.maxHp) ? spec.maxHp : 0);
  const destroyed = maxHp <= 0;
  if (spec.kind === 'infrared') {
    return {
      kind: 'infrared',
      time: 0,
      hp: maxHp,
      maxHp,
      destroyed,
      phase: 'ready',
      activeLeft: 0,
      cooldownLeft: 0,
      keyHeld: false,
      sweepPhase: 0,
      nextTrackNumber: 1,
      tracks: new Map(),
    };
  }
  return {
    kind: 'radar',
    time: 0,
    hp: maxHp,
    maxHp,
    destroyed,
    phase: 'ready',
    activeLeft: 0,
    cooldownLeft: 0,
    keyHeld: false,
    pulseIndex: 0,
    nextPulseAt: 0,
    lastPulseAt: null,
    waveRadius: 0,
    nextTrackNumber: 1,
    tracks: new Map(),
    pending: [],
  };
}

function pruneTracks(state: DetectorState, touched: ReadonlySet<string>, now: number): void {
  for (const [targetId, track] of state.tracks) {
    if (touched.has(targetId)) continue;
    if (track.contact.expiresAt <= now) state.tracks.delete(targetId);
  }
}

/** 步进收尾清理：保留本步内刚刷新过的接触（detectedAt ≥ keepDetectedAtOrAfter），其余按 expiresAt 过期 */
function pruneExpiredAt(state: DetectorState, now: number, keepDetectedAtOrAfter: number): void {
  for (const [targetId, track] of state.tracks) {
    if (track.contact.detectedAt >= keepDetectedAtOrAfter - 1e-12) continue;
    if (track.contact.expiresAt <= now) state.tracks.delete(targetId);
  }
}

function sortedContacts(state: DetectorState): DetectorContact[] {
  return [...state.tracks.values()]
    .sort((a, b) => a.trackNumber - b.trackNumber)
    .map((t) => t.contact);
}

/** 单次扫描步的产物（内部用；最终由 stepDetector 组装成带按键状态的 DetectorFrame） */
interface DetectorScanResult {
  readonly contacts: DetectorContact[];
  readonly beam: InfraredBeamState | null;
  readonly wave: RadarWaveState | null;
}

function buildFrame(
  state: DetectorState,
  spec: DetectorSpec,
  scan: DetectorScanResult | null,
): DetectorFrame {
  const active = state.phase === 'active';
  return {
    kind: state.kind,
    detectorId: spec.id,
    time: state.time,
    contacts: sortedContacts(state),
    beam: active && scan ? scan.beam : null,
    wave: active && scan ? scan.wave : null,
    phase: state.phase,
    activeLeft: state.activeLeft,
    cooldownLeft: state.cooldownLeft,
  };
}

/** 按下沿激活：进入 active、重置本轮扫描起点（红外扫掠相位归零；雷达激活瞬间发第一圈圆波） */
function activateDetector(state: DetectorState, spec: DetectorSpec, atTime: number): void {
  state.phase = 'active';
  state.activeLeft = Math.max(0, Number.isFinite(spec.maxActiveTime) ? spec.maxActiveTime : 0);
  state.cooldownLeft = 0;
  if (state.kind === 'infrared') {
    state.sweepPhase = 0;
  } else {
    state.nextPulseAt = atTime;
    state.lastPulseAt = null;
    state.waveRadius = 0;
    state.pending.length = 0;
  }
}

/** 停止探测（松开按键或到点）：进入冷却；冷却从停止时刻起算，restDt 为本步内停止后剩余的时间 */
function endDetectorActivation(state: DetectorState, spec: DetectorSpec, restDt: number): void {
  state.phase = 'cooldown';
  state.activeLeft = 0;
  if (state.kind === 'radar') state.pending.length = 0;
  const cd = Math.max(0, Number.isFinite(spec.cooldown) ? spec.cooldown : 0);
  state.cooldownLeft = Math.max(0, cd - Math.max(0, restDt));
  if (state.cooldownLeft <= 1e-12) {
    state.cooldownLeft = 0;
    state.phase = 'ready';
  }
}

/**
 * 步进探测器一帧（原地更新 state），返回本帧的有效接触、扫描形态与按键状态。
 * 按键系统：keyHeld 为探测器按键（spec.keyBinding，默认 'KeyF'）当前是否按下。
 * - dt ≤ 0 或非法时只返回当前状态（不推进时钟、不处理按键、不扫描）；
 * - 按键状态机：
 *     ready + 按下沿（held 由 false→true）→ active，activeLeft = maxActiveTime；
 *     active + 按住 → 扫描，activeLeft 递减；松开或 activeLeft 归零 → cooldown（cooldownLeft = cooldown）；
 *     cooldown → cooldownLeft 递减，归零回 ready；冷却结束后必须松开再按（新的按下沿）才会再次激活；
 * - 只有 active 阶段（含本步内激活 / 尚未停止的时间段）才扫描并刷新接触；
 *   ready / cooldown 阶段不产生新接触，已有接触按 expiresAt 自然过期；
 * - 红外：推进扫掠相位（按光速），对扇区内、通视、未被草丛隐蔽的存活目标生成精确接触；
 *   只有光束在本步内确实扫到目标方位角时才登记，detectedAt = 光束扫到的时刻；
 * - 雷达：到点发射圆波脉冲（激活瞬间立即发第一圈，之后每 pulseInterval 一圈），对 60 格内、无实体墙阻挡的存活目标
 *   生成量化圆点与 IFF 标记；只有圆波波前在本步内到达目标时才落图，detectedAt = 脉冲时刻 + 距离 / 光速；
 * - 接触保留到 expiresAt（detectedAt + contactHold），超时自动移除；航迹号在探测器生命周期内单调递增；
 * - 已被打掉（state.destroyed 或 hp ≤ 0）：按键无效、只推进时钟，不扫描、不产生接触，beam / wave 恒为 null。
 */
export function stepDetector(
  state: DetectorState,
  spec: DetectorSpec,
  platform: DetectorPlatform,
  targets: readonly DetectorTarget[],
  map: MapState | null,
  dt: number,
  keyHeld = false,
): DetectorFrame {
  if (state.kind !== spec.kind) {
    throw new Error(`探测器状态种类（${state.kind}）与规格种类（${spec.kind}）不一致`);
  }
  const held = keyHeld === true;
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;

  if (!isDetectorOperational(state)) {
    state.destroyed = true;
    state.phase = 'ready';
    state.activeLeft = 0;
    state.cooldownLeft = 0;
    state.keyHeld = held;
    state.tracks.clear();
    if (state.kind === 'radar') state.pending.length = 0;
    if (step > 0) state.time += step;
    return {
      kind: state.kind,
      detectorId: spec.id,
      time: state.time,
      contacts: [],
      beam: null,
      wave: null,
      phase: state.phase,
      activeLeft: 0,
      cooldownLeft: 0,
    };
  }

  if (step <= 0) {
    return buildFrame(state, spec, null);
  }

  const t0 = state.time;
  const t1 = t0 + step;
  const pressedEdge = held && !state.keyHeld;
  let scanDt = 0;
  let stopAfterScan = false;
  let restAfterStop = 0;

  if (state.phase === 'ready') {
    if (pressedEdge) {
      activateDetector(state, spec, t0);
      const activeTime = Math.min(step, state.activeLeft);
      scanDt = activeTime;
      state.activeLeft -= activeTime;
      if (state.activeLeft <= 1e-12) {
        stopAfterScan = true;
        restAfterStop = step - activeTime;
      }
    }
  } else if (state.phase === 'active') {
    if (!held) {
      // 松开按键：立即停止探测并进入冷却（本步不再扫描）
      stopAfterScan = true;
      restAfterStop = step;
    } else {
      const activeTime = Math.min(step, state.activeLeft);
      scanDt = activeTime;
      state.activeLeft -= activeTime;
      if (state.activeLeft <= 1e-12) {
        stopAfterScan = true;
        restAfterStop = step - activeTime;
      }
    }
  } else {
    // cooldown
    state.cooldownLeft = Math.max(0, state.cooldownLeft - step);
    if (state.cooldownLeft <= 1e-12) {
      state.cooldownLeft = 0;
      state.phase = 'ready';
    }
  }
  state.keyHeld = held;

  let scan: DetectorScanResult | null = null;
  if (scanDt > 0) {
    if (state.kind === 'infrared' && spec.kind === 'infrared') {
      scan = stepInfrared(state, spec, platform, targets, map, scanDt);
    } else if (state.kind === 'radar' && spec.kind === 'radar') {
      scan = stepRadar(state, spec, platform, targets, map, scanDt);
    }
  }
  // 先结算本步探测窗口内的回波 / 接触，再结束激活（停止后未到达的圆波作废并进入冷却）
  if (stopAfterScan) {
    endDetectorActivation(state, spec, restAfterStop);
  }
  // 扫描函数把 state.time 推进到 t0 + scanDt；本步完整时钟仍推进到 t1，并按 t1 清理过期接触
  state.time = t1;
  pruneExpiredAt(state, t1, t0);
  return buildFrame(state, spec, scan);
}

function stepInfrared(
  state: InfraredDetectorState,
  spec: InfraredDetectorSpec,
  platform: DetectorPlatform,
  targets: readonly DetectorTarget[],
  map: MapState | null,
  dt: number,
): DetectorScanResult {
  const halfRad = infraredHalfAngleRad(spec);
  const period = irSweepPeriod(spec);
  const t0 = state.time;
  const phase0 = state.sweepPhase;
  const touched = new Set<string>();

  if (dt > 0) {
    const t1 = t0 + dt;
    const roundTrip = irSweepRoundTripLength(spec);
    const advance = roundTrip > 0 ? (dt * Math.max(0, spec.sweepSpeed)) / roundTrip : 0;
    state.sweepPhase = mod1(phase0 + advance);
    state.time = t1;

    for (const target of targets) {
      if (!target.alive) continue;
      if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) continue;
      const dx = target.x - platform.x;
      const dy = target.y - platform.y;
      const d = Math.hypot(dx, dy);
      if (d > spec.range + 1e-9) continue;
      const az = d > 1e-9 ? Math.atan2(dy, dx) : platform.angle;
      const delta = d > 1e-9 ? wrapAngle(az - platform.angle) : 0;
      if (Math.abs(delta) > halfRad + 1e-12) continue;
      if (!canInfraredSee(map, platform, target)) continue;

      // 光速扫掠：只有光束在本步内确实扫到目标方位角时才登记接触，detectedAt = 光束扫到的时刻
      const delay = irCrossingDelay(phase0, delta, halfRad, period);
      if (delay > dt + 1e-15) continue;
      const detectedAt = t0 + Math.min(dt, delay);
      const prev = state.tracks.get(target.id);
      const trackNumber = prev ? prev.trackNumber : state.nextTrackNumber++;
      const firstDetectedAt = prev ? prev.firstDetectedAt : detectedAt;
      const contact: InfraredContact = {
        detectorId: spec.id,
        kind: 'infrared',
        trackId: `infrared-${trackNumber}`,
        targetClass: target.category ?? 'vehicle',
        iff: 'unknown',
        x: target.x,
        y: target.y,
        azimuth: wrapAngle(az),
        distance: d,
        errorRadius: 0,
        approx: false,
        targetHeading: wrapAngle(target.heading),
        targetTurretHeading:
          target.turretHeading !== undefined && Number.isFinite(target.turretHeading)
            ? wrapAngle(target.turretHeading)
            : null,
        firstDetectedAt,
        detectedAt,
        expiresAt: detectedAt + Math.max(0, spec.contactHold),
      };
      state.tracks.set(target.id, { trackNumber, targetId: target.id, firstDetectedAt, contact });
      touched.add(target.id);
    }
    pruneTracks(state, touched, t1);
  }

  return {
    contacts: sortedContacts(state),
    beam: {
      sweepPhase: state.sweepPhase,
      angle: irBeamAngle(platform.angle, spec, state.sweepPhase),
      centerAngle: wrapAngle(platform.angle),
      halfAngleDeg: spec.halfAngleDeg,
      range: spec.range,
      direction: state.sweepPhase < 0.5 ? 1 : -1,
    },
    wave: null,
  };
}

/** 登记 / 刷新一条雷达接触：航迹号在探测器生命周期内单调递增，不对外暴露目标 id */
function registerRadarContact(
  state: RadarDetectorState,
  spec: RadarDetectorSpec,
  targetId: string,
  targetClass: DetectorTargetClass,
  approx: RadarApproxPosition,
  iff: 'friendly' | 'enemy' | 'neutral',
  pulseIndex: number,
  detectedAt: number,
  touched: Set<string>,
): void {
  const prev = state.tracks.get(targetId);
  const trackNumber = prev ? prev.trackNumber : state.nextTrackNumber++;
  const firstDetectedAt = prev ? prev.firstDetectedAt : detectedAt;
  const contact: RadarContact = {
    detectorId: spec.id,
    kind: 'radar',
    trackId: `radar-${trackNumber}`,
    targetClass,
    iff,
    x: approx.x,
    y: approx.y,
    azimuth: approx.azimuth,
    distance: approx.range,
    errorRadius: approx.errorRadius,
    approx: true,
    pulseIndex,
    firstDetectedAt,
    detectedAt,
    expiresAt: detectedAt + Math.max(0, spec.contactHold),
  };
  state.tracks.set(targetId, { trackNumber, targetId, firstDetectedAt, contact });
  touched.add(targetId);
}

function stepRadar(
  state: RadarDetectorState,
  spec: RadarDetectorSpec,
  platform: DetectorPlatform,
  targets: readonly DetectorTarget[],
  map: MapState | null,
  dt: number,
): DetectorScanResult {
  const t0 = state.time;
  const touched = new Set<string>();

  if (dt > 0) {
    const t1 = t0 + dt;
    const interval = Math.max(1e-6, spec.pulseInterval);
    const waveSpeed = Math.max(1e-9, spec.waveSpeed);
    if (state.nextPulseAt < t0 - 1e-9) state.nextPulseAt = t0;

    // 到点发射圆波脉冲（大步长时可能连发多圈，按各自发射时刻依次结算）
    while (state.nextPulseAt <= t1 + 1e-12) {
      const pulseAt = state.nextPulseAt;
      state.pulseIndex += 1;
      state.lastPulseAt = pulseAt;

      for (const target of targets) {
        if (!target.alive) continue;
        if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) continue;
        const dx = target.x - platform.x;
        const dy = target.y - platform.y;
        const d = Math.hypot(dx, dy);
        if (d > spec.range + 1e-9) continue;
        if (!canRadarSee(map, platform, target)) continue;

        const approx = radarApproxPosition(platform.x, platform.y, target.x, target.y, spec);
        const iff = radarIffOf(target, platform.ownerSide);
        const targetClass = target.category ?? 'vehicle';
        // 光速传播：圆波到达目标的时刻 = 脉冲发射时刻 + 距离 / 光速
        const arrival = pulseAt + d / waveSpeed;
        if (arrival <= t1 + 1e-15) {
          registerRadarContact(state, spec, target.id, targetClass, approx, iff, state.pulseIndex, arrival, touched);
        } else {
          // 步长比光速传播时间还小时（仅微步测试会出现）：登记待定，波前到达的那一步再落图
          state.pending.push({
            targetId: target.id,
            arrival,
            approx,
            iff,
            targetClass,
            pulseIndex: state.pulseIndex,
          });
        }
      }
      state.nextPulseAt += interval;
    }

    // 结算本步内圆波波前已到达的待定回波
    for (let i = state.pending.length - 1; i >= 0; i -= 1) {
      const hit = state.pending[i];
      if (!hit || hit.arrival > t1 + 1e-15) continue;
      registerRadarContact(
        state,
        spec,
        hit.targetId,
        hit.targetClass,
        hit.approx,
        hit.iff,
        hit.pulseIndex,
        hit.arrival,
        touched,
      );
      state.pending.splice(i, 1);
    }

    state.time = t1;
    pruneTracks(state, touched, t1);
  }

  let wave: RadarWaveState | null = null;
  if (state.lastPulseAt !== null) {
    const radius = Math.min(
      spec.range,
      Math.max(0, (state.time - state.lastPulseAt) * Math.max(0, spec.waveSpeed)),
    );
    state.waveRadius = radius;
    wave = {
      pulseIndex: state.pulseIndex,
      emittedAt: state.lastPulseAt,
      radius,
      maxRange: spec.range,
      speed: spec.waveSpeed,
    };
  }

  return {
    contacts: sortedContacts(state),
    beam: null,
    wave,
  };
}
