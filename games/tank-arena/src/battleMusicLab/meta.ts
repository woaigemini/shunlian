/**
 * 战斗音乐重设计 · 保留的六种方向设定（UI 文案、烘焙清单与测试共用）
 *
 * 按试听筛选结果只保留以下六首：
 *   - V1 铁幕压境 / V2 沙暴狂飙 / V4 冷钢七拍：完整 16 小节版本；
 *   - V6 终局协议：只取第一段「序章 静默警报」（4 小节）并循环；
 *   - V7 惊魂遭遇 / V9 心跳接触：只保留前两段（4 小节纯静音 + 4 小节惊吓余波）并循环，
 *     惊吓重击前不渲染任何声音，靠绝对的静→爆反差让惊吓突然出现。
 * 所有曲目在每个段落内部都加入轻微音高调制（约 ±10 音分慢速漂移，不改调性）。
 * 全部作为独立原型烘焙到 public/assets/maps/battle-redesign/，供逐一试听。
 */

import type { BiomeId } from '../mapTerrain';

export interface BattleStructureSection {
  /** 段落代号：A / A′ / B / C / ⚡ ... */
  label: string;
  /** 段落标题 */
  name: string;
  /** 起始小节（0 基，含） */
  startBar: number;
  /** 结束小节（0 基，不含） */
  endBar: number;
  /** 编曲要点 */
  note: string;
}

export interface BattleVariantMeta {
  id: string;
  code: string;
  name: string;
  englishName: string;
  genre: string;
  tagline: string;
  bpm: number;
  bars: number;
  /** 每小节拍数（四分音符计；7/8 为 3.5） */
  beatsPerBar: number;
  keyName: string;
  description: string;
  groove: string;
  harmony: string;
  instrumentation: string;
  mixNote: string;
  tags: string[];
  suggestedBiomes: BiomeId[];
  /** 卡片强调色（起点 / 终点） */
  accent: string;
  accent2: string;
  structure: BattleStructureSection[];
  /** 敌我接触「惊吓点」所在小节（0 基）；仅接触惊吓向曲目设置 */
  contactShockBar?: number;
}

export const BATTLE_VARIANTS: readonly BattleVariantMeta[] = [
  {
    id: 'iron-curtain',
    code: 'V1',
    name: '铁幕压境',
    englishName: 'Iron Curtain',
    genre: '工业金属 · 半拍进行曲',
    tagline: '半拍重击 + 铁砧 + 双轨失真闷音，钢铁履带碾过废墟。',
    bpm: 112,
    bars: 16,
    beatsPerBar: 4,
    keyName: 'D 弗里几亚（D–bE–F–G–A–Bb–C）',
    description:
      '旧版用「太鼓 + 全音符铺底 + 低音铜管」表达压迫感，但四小节一循环、铺底不换气，听久了像背景嗡鸣。V1 改用半拍（Half-time）重型律动：底鼓与军鼓把时间拉宽，铁砧在反拍敲出冷硬工业火花；双轨失真节奏吉他只弹根音—五度—八度的闷音 Chug，与嘶吼低音锁死；铜管不再当铺底，而是像军号一样抛出两小节一应的 D–bE–D 主题，B 段撤掉吉他换成合唱与太鼓仪式律动，再让全编制碾回开头。',
    groove:
      '112 BPM 半拍：重底鼓落在 1 拍与 2.5 拍，军鼓钉在 3 拍，太鼓垫底，铁砧在反拍与句尾点出金属敲击；A′ 与 A″ 加入 16 分切分底鼓和开镲抬句尾。',
    harmony:
      'D 弗里几亚：主段 D–D–bE–D 的降二级回摆制造铁幕压下的阴冷；B 段 Dm–Bb–Cm 慢速抬升；A″ 用 F–bE–D 收束，三全音只作低声部阴影，不再满屏刺点。',
    instrumentation:
      '摇滚/工业底鼓、重军鼓、太鼓、铁砧、闭/开镲、吊镲、通鼓；嘶吼失真低音（growl）、双轨录制失真节奏吉他（预高通→tanh 过载→箱体低通+中频峰）、低音铜管声部、三共振峰合唱、三角铺底；乒乓延迟只在铜管独奏句使用，主混响带 190Hz 低切。',
    mixNote: '鼓与低音居中锁死，双轨吉他左右铺开；tanh 软削波收尾把整体响度顶到 0.94 峰值附近；每段加入 ±10 音分慢速音高调制。',
    tags: ['半拍重型律动', '双轨失真吉他', '铁砧金属敲击', '铜管军号主题', '合唱 B 段'],
    suggestedBiomes: ['city', 'plains'],
    accent: '#f97316',
    accent2: '#fb7185',
    structure: [
      { label: 'A', name: '铁幕启幕', startBar: 0, endBar: 4, note: '半拍重鼓 + 铁砧 + 低音铜管抛出 D–bE–D 动机，末两小节闷音吉他与闭镲潜入' },
      { label: 'A′', name: '钢铁合围', startBar: 4, endBar: 8, note: '双轨失真闷音 Chug 压入，切分底鼓、太鼓叠层，铜管双声部与和声长音' },
      { label: 'B', name: '地下暗流', startBar: 8, endBar: 12, note: '鼓组退为太鼓/铁砧机械律动，合唱 Dm–Bb–Cm 铺底，十六分贝斯推进，Riser 冲回主段' },
      { label: 'A″', name: '全面碾压', startBar: 12, endBar: 16, note: '全编制总攻：铜管八度齐奏、开镲与十六分沙锤，末小节通鼓与军鼓过门接回开头' },
    ],
  },
  {
    id: 'sandstorm-overdrive',
    code: 'V2',
    name: '沙暴狂飙',
    englishName: 'Sandstorm Overdrive',
    genre: '沙漠摇滚 · 异域金属',
    tagline: '切分摇滚鼓 + 八度拨弦贝斯 + 双轨失真吉他，把弗里几亚属音阶弹成卷沙热风。',
    bpm: 126,
    bars: 16,
    beatsPerBar: 4,
    keyName: 'E 弗里几亚属音阶（E–F–G#–A–B–C–D）',
    description:
      '如果说旧版沙漠战斗曲是「低沉肃杀」，V2 就是「烈日追猎」：它保留了异域增二度的紧张感，却换成完全不同的摇滚驱动力。底鼓与军鼓打出切分反拍，沙锤、拍手、边击和通鼓组成手鼓层；拨弦贝斯在根音与高八度之间跳进，失真节奏吉他不再只做背景闷音，而是与主音对答；主奏是一条带延迟的蛇形锯齿主音，沿着 E–F–G#–A 的增二度音程蜿蜒，B 段放宽成半拍让旋律真正唱出来。',
    groove:
      '126 BPM 摇滚律动：底鼓踩 1 拍与两处切分，军鼓钉 2/4 拍，八分闭镲 + 十六分沙锤铺满，边击/高音通鼓在句尾做手鼓式切分；B 段半拍放宽并改用通鼓与沙锤推进。',
    harmony:
      'E 弗里几亚属音阶（增二度 F–G# 是风味核心）：A/A′ 以 E–E–F–E、E–E–G–F 的强力和弦回摆；B 段走 Am–F–E–Dm；A″ 回归 E–E–F–D 的冲刺进行。',
    instrumentation:
      '摇滚底鼓、军鼓、拍手、闭/开镲、吊镲、边击、沙锤、高/中/低通鼓；拨弦式失真贝斯（带八度跳进与滑音感）、双轨失真节奏吉他、蛇形锯齿主音（乒乓延迟）、铜管和弦刺点、暖色三角铺底。',
    mixNote: '主音走独立延迟总线后并入主混音，混响整体克制（暗而短），保留沙锤与通鼓的空气感；软削波驱动 1.9，听感更「干、烈、往前冲」；每段加入 ±10 音分慢速音高调制。',
    tags: ['增二度异域旋律', '切分摇滚鼓', '沙锤手鼓层', '八度跳进贝斯', '蛇形锯齿主音'],
    suggestedBiomes: ['desert', 'plains'],
    accent: '#facc15',
    accent2: '#fb923c',
    structure: [
      { label: 'A', name: '热风追击', startBar: 0, endBar: 4, note: '切分摇滚鼓 + 沙锤 + 拍手，拨弦贝斯八度跳进，锯齿主音抛出 E–F–G# 主题' },
      { label: 'A′', name: '沙丘合围', startBar: 4, endBar: 8, note: '双轨吉他切入切分强力和弦，主音上翻八度，铜管在三全音/降二级落点齐奏' },
      { label: 'B', name: '海市蜃楼', startBar: 8, endBar: 12, note: '半拍放宽：通鼓与沙锤律动，Am–F–E–Dm 和声，主音长音 + 延迟独奏' },
      { label: 'A″', name: '沙暴回卷', startBar: 12, endBar: 16, note: '全编制冲刺回归，主音与铜管齐奏，十六分沙锤与通鼓过门卷回开头' },
    ],
  },
  {
    id: 'cold-steel-in-seven',
    code: 'V4',
    name: '冷钢七拍',
    englishName: 'Cold Steel in Seven',
    genre: '奇数拍工业金属 · 7/8 机械进行曲',
    tagline: '7/8 拍（3+2+2）齿轮咬合：脉冲低音、顿弓弦乐、FM 钟琴与失谐铜管。',
    bpm: 126,
    bars: 16,
    beatsPerBar: 3.5,
    keyName: 'C 弗里几亚（C–Db–Eb–F–G–Ab–Bb）',
    description:
      'V4 连拍号都换成 7/8（每小节 7 个八分音符，按 3+2+2 分组），是保留曲目里最「机械」的一首：没有四踩底鼓也没有摇滚反拍，底鼓、铁砧、边击和闭镲像齿轮一样卡在 3+2+2 的齿槽里；一条十四格脉冲低音从头咬到尾，失谐铜管不再只吹主题，而是变成长音齿轮压在底层。前半段靠 FM 钟琴固定音型和顿弓弦乐十六分音型逐步上紧发条，后半段太鼓加入、铜管和弦与合唱一起把冷钢机器推到全速。因为每小节只有 3.5 拍，16 小节循环只有约 26.7 秒，但 7/8 的律动让每次回环都像重新挂上一档。',
    groove:
      '126 BPM、7/8 拍（每小节 = 14 个十六分格，3+2+2 重音落在第 1/4/6 个八分）：底鼓踩 0、3、6、10 格，边击/军鼓落在 4 与 12 格；闭镲八分贯穿，铁砧敲 6/10 格；B 段太鼓叠底、底鼓加密并加入十六分闭镲。',
    harmony:
      'C 弗里几亚：A 段八小节根音 C–C–Db–C–Eb–Db–C–Db；B 段 C–Eb–Db–C–Ab–Bb–C–Db，全部围绕 C 的降二级 Db 与降三级 Eb 制造冷硬摩擦；铜管以四度/五度叠置长音为主，避免三和弦的「暖」。',
    instrumentation:
      '工业摇滚底鼓、边击/紧军鼓、铁砧（左右两轨微错位）、闭/开镲、太鼓、通鼓；脉冲合成贝斯、FM 钟琴固定音型、顿弓弦乐（十六分）、三层失谐低音铜管、三共振峰合唱；无失真吉他。',
    mixNote: '铁砧与钟琴被放到左右两侧形成冷金属反光，铜管/合唱居中，7/8 重音用乒乓延迟只给钟琴；软削波驱动 2.1，低频干净（26Hz 高通 ×2）保证奇数拍不浑；每段加入 ±10 音分慢速音高调制。',
    tags: ['7/8 奇数拍', '3+2+2 重音', '钟琴+顿弓弦乐', '纯合成无吉他', '机械冷感'],
    suggestedBiomes: ['snow', 'future'],
    accent: '#94a3b8',
    accent2: '#38bdf8',
    structure: [
      { label: 'A1', name: '齿轮启动', startBar: 0, endBar: 4, note: '7/8 底鼓/铁砧/闭镲/边击咬合，脉冲低音与铜管长音压住底盘，节奏留白' },
      { label: 'A2', name: '发条上紧', startBar: 4, endBar: 8, note: 'FM 钟琴固定音型与顿弓弦乐十六分切入，开镲与开合底鼓推进，Riser 推到 B 段' },
      { label: 'B', name: '冷钢全开', startBar: 8, endBar: 16, note: '太鼓与密集底鼓推进，铜管三声部重奏主题、合唱铺底，末小节通鼓过门挂回 7/8 下一档' },
    ],
  },
  {
    id: 'endgame-protocol',
    code: 'V6',
    name: '终局协议',
    englishName: 'Endgame Protocol',
    genre: '电影混合管弦 · 电子终局（序章循环版）',
    tagline: '只取第一段「静默警报」循环：超低冲击、玻璃钟琴、合唱与三角铺底，已删去末尾突兀的 Riser 收尾。',
    bpm: 120,
    bars: 4,
    beatsPerBar: 4,
    keyName: 'D 和声小调（D–E–F–G–A–Bb–C#）',
    description:
      'V6 只保留原第一段「序章 静默警报」并循环：超低频冲击（Sub Boom）、FM 钟琴玻璃琶音（Dm–Dm–Bb–A）、三共振峰合唱渐起、三角铺底与零星太鼓点入；已删去原末小节用于衔接 A 段的 Riser 上扬，循环末尾保持平稳并自然接回开头。和声小调的 C# 导音保留终局般的宿命感，4 小节（约 8 秒）短循环适合作为战斗前的压迫底噪或过场；每段内部加入轻微音高调制。',
    groove:
      '120 BPM · 4 小节循环：超低冲击落在第 1、3 小节，太鼓在第 2、3 小节零星点入，循环末尾保持平稳接回开头（已删去原末小节 Riser）；无底鼓/军鼓推进，整体留白。',
    harmony:
      'D 和声小调：Dm–Dm–Bb–A，末小节挂 A 属和弦，跨过循环接缝回到 Dm；和声小调的 C# 导音制造宿命张力。',
    instrumentation:
      '超低冲击（Sub Boom）、FM 钟琴玻璃琶音、三共振峰合唱、三角铺底、零星太鼓；钟琴走独立乒乓延迟总线。',
    mixNote: '混响空间最大（wet 0.24、decay 0.88、size 1.25），190Hz 低切保证低频冲击干净；软削波驱动 2.0；每段加入 ±10 音分慢速音高调制。',
    tags: ['仅取第一段循环', '4 小节短循环', '玻璃钟琴+合唱', '超低冲击', '±10 音分音高调制'],
    suggestedBiomes: ['future', 'city'],
    accent: '#a78bfa',
    accent2: '#38bdf8',
    structure: [
      { label: '序章', name: '静默警报', startBar: 0, endBar: 4, note: '超低冲击 + FM 钟琴玻璃琶音 + 合唱 Dm–Bb–A + 三角铺底，太鼓零星点入，末尾平稳接回开头（已删去原 Riser 收尾）' },
    ],
  },
  {
    id: 'contact-shock',
    code: 'V7',
    name: '惊魂遭遇',
    englishName: 'Contact Shock',
    genre: '恐怖惊悚 · 管弦混合',
    tagline: '低音量潜伏后第 5 小节第 1 拍惊吓重击炸出；只保留前两段并循环，已删去末尾突兀的收尾推进。',
    bpm: 108,
    bars: 8,
    beatsPerBar: 4,
    keyName: 'D 小调（D–E–F–G–A–Bb–C，惊吓点叠 bE–Ab–A 不协和簇）',
    description:
      '只保留原第一、二段并循环：前 4 小节是压低音量的死寂潜伏——超低持续音、心跳底鼓、秒针边击、失谐玻璃簇与远处声呐 FM 点音吊住神经；第 5 小节第 1 拍惊吓重击炸出——Sub Boom + 双吊镲 + 双铁砧 + D–bE–Ab–A 不协和铜管簇 + 滑音尖啸与高频 FM 嘶鸣；随后 4 小节用警报式脉冲、军鼓滚奏与嘶吼失真低音把惊魂未定推向交火，最后平稳接回潜伏。第一段末尾惊吓音出来之前的渐强 Riser 已删去，避免惊吓前出现突兀的上扬推进；原第二段末尾用于衔接第三段的 Riser、十六分底鼓加花与整小节军鼓滚奏也已删去，避免循环末尾出现突兀的收尾推进；每段内部加入轻微音高调制。',
    groove:
      '108 BPM · 8 小节循环：前 4 小节潜伏只有心跳底鼓（1 拍与 2.5 拍轻击）+ 秒针边击（已删去惊吓前 Riser）；第 5 小节第 1 拍惊吓重击，之后加入十六分脉动底鼓与太鼓推进，第 6 小节后半有一次短军鼓过门，第 7 小节保持平稳律动接回潜伏（已删去末尾 16 分底鼓加花、整小节滚奏与 Riser）。',
    harmony:
      'D 小调：潜伏段 D 持续低音叠降二级（Eb）与三全音（Ab）阴影；惊吓点用 D–Eb–Ab–A 四音簇；余波段 D 踏板 + 降二级（Eb）与三全音（Ab）经过音制造不安。',
    instrumentation:
      '超低持续正弦、心跳底鼓、边击、失谐玻璃铺底、声呐 FM 钟琴；惊吓簇（Sub Boom / 双吊镲 / 双铁砧 / 不协和铜管簇 / 滑音尖啸 / 高频 FM 嘶鸣）、警报脉冲主音、嘶吼失真低音、脉动底鼓、太鼓、短军鼓过门、低音铜管长音。',
    mixNote: '潜伏段压低音量，惊吓点用短促瞬态与宽立体声冲击制造最大动态反差；主混响带 190Hz 低切与 6.2kHz 高切，警报与尖啸走乒乓延迟总线；每段加入 ±10 音分慢速音高调制。',
    tags: ['接触惊吓', '低音量潜伏', '静→爆反差', '只保留前两段', '±10 音分音高调制'],
    suggestedBiomes: ['city', 'snow'],
    accent: '#f43f5e',
    accent2: '#fbbf24',
    contactShockBar: 4,
    structure: [
      { label: 'A', name: '死寂潜伏', startBar: 0, endBar: 4, note: '超低持续音 + 心跳底鼓 + 秒针边击 + 失谐玻璃簇 + 声呐 FM 点音，音量压低（已删去原末尾惊吓前的渐强 Riser）' },
      { label: '⚡', name: '遭遇惊吓', startBar: 4, endBar: 8, note: '第 5 小节第 1 拍突袭：Sub Boom + 吊镲 + 铁砧 + D–bE–Ab–A 不协和铜管簇 + 滑音尖啸；随后警报脉冲、脉动底鼓与嘶吼低音推进，第 7 小节平稳接回潜伏（已删去原末尾 Riser / 滚奏收尾推进）' },
    ],
  },
  {
    id: 'heartbeat-contact',
    code: 'V9',
    name: '心跳接触',
    englishName: 'Heartbeat Contact',
    genre: '科幻恐怖合成 · 慢速惊悚',
    tagline: '低音量心跳潜伏后第 5 小节第 1 拍合成惊吓簇炸开；只保留前两段并循环，已删去末尾突兀的收尾推进。',
    bpm: 96,
    bars: 8,
    beatsPerBar: 4,
    keyName: 'F# 小调（F#–G–A–B–C#–D–E，含 b2 G 与减五度 C）',
    description:
      '只保留原第一、二段并循环：前 4 小节是压低音量的心跳潜伏——lub-dub 心跳底鼓、失谐模拟铺底、声呐 FM 钟琴与不协和玻璃簇铺出「有什么东西正在靠近」的压迫感；第 5 小节第 1 拍接触惊吓重击炸开——超低冲击 + F#–G–C–C# 失谐合成不协和簇 + 高频尖啸 + 双吊镲同时落下，心跳骤停半拍后转为十六分合成琶音、脉冲低音、通鼓与军鼓的紧张推进，最后平稳接回潜伏。第一段末尾惊吓音出来之前的渐强 Riser 已删去，避免惊吓前出现突兀的上扬推进；原第二段末尾用于衔接第三段的 Riser、十六分底鼓加花、军鼓滚奏与通鼓过门也已删去，避免循环末尾出现突兀的收尾推进；每段内部加入轻微音高调制。',
    groove:
      '96 BPM · 8 小节循环：前 4 小节为 lub-dub 心跳底鼓（1 拍与 1.75 拍）+ 稀疏边击（已删去惊吓前 Riser）；第 5 小节第 1 拍惊吓重击后，心跳骤停半拍再从第 1 拍后半恢复八分脉冲底鼓，余波段加入军鼓、通鼓与十六分闭镲推进，第 7 小节保持平稳律动接回潜伏（已删去末尾 16 分底鼓加花、军鼓滚奏、通鼓过门与 Riser）。',
    harmony:
      'F# 小调：潜伏段 F# 持续低音 + b2（G）与减五度（C）微光；接触点 F#–G–C–C# 合成簇（b2 G 与减五度 C）；余波段 F#m–F#m–D–E。',
    instrumentation:
      'lub-dub 心跳底鼓、边击、声呐 FM 钟琴、失谐锯齿/玻璃铺底；接触惊吓簇（Sub Boom / 双吊镲 / F#–G–C–C# 合成簇 / 高频尖啸 / 高频 FM 嘶鸣）、十六分合成琶音、脉冲低音、电子底鼓、军鼓、通鼓、闭镲、稀疏锯齿主音、暗色铺底。',
    mixNote: '潜伏段用暗滤波并压低音量，惊吓点突然打开动态；琶音、主音与钟琴共用乒乓延迟总线，混响 wet 0.18，软削波驱动 2.0；每段加入 ±10 音分慢速音高调制。',
    tags: ['接触惊吓', '心跳底鼓 lub-dub', '只保留前两段', '合成不协和簇', '±10 音分音高调制'],
    suggestedBiomes: ['future', 'neon'],
    accent: '#818cf8',
    accent2: '#f472b6',
    contactShockBar: 4,
    structure: [
      { label: 'A', name: '有什么在靠近', startBar: 0, endBar: 4, note: 'lub-dub 心跳底鼓 + 失谐铺底 + 声呐 FM 钟琴 + 玻璃簇微光，低通压暗（已删去原末尾惊吓前的渐强 Riser）' },
      { label: '⚡', name: '接触发生', startBar: 4, endBar: 8, note: '第 5 小节第 1 拍：Sub Boom + 吊镲 + F#–G–C–C# 合成簇 + 高频尖啸；心跳骤停半拍后转为十六分琶音与脉冲低音推进，第 7 小节平稳接回潜伏（已删去原末尾 Riser / 滚奏过门）' },
    ],
  },
];

export function getBattleVariantMeta(id: string): BattleVariantMeta {
  const found = BATTLE_VARIANTS.find((v) => v.id === id);
  if (!found) throw new Error(`未知战斗音乐重设计曲目：${id}`);
  return found;
}
/**
 * 正式版按地图自动选曲表：
 * - 六首保留曲目覆盖七张地图，火山口沿用「V1 铁幕压境」的工业重压氛围；
 * - 其他地图均使用各自 suggestedBiomes 中的首选曲目，避免同图随机换曲。
 * 该表是 GameApp 自动战斗音乐的唯一口径，试听页与测试也读取它。
 */
export const BIOME_BATTLE_MUSIC: Readonly<Record<BiomeId, string>> = Object.freeze({
  desert: 'sandstorm-overdrive',
  plains: 'iron-curtain',
  snow: 'cold-steel-in-seven',
  volcano: 'iron-curtain',
  city: 'contact-shock',
  neon: 'heartbeat-contact',
  future: 'endgame-protocol',
});

/** 取某张地图进入战斗时应自动播放的战斗音乐 ID */
export function getBattleMusicForBiome(biome: BiomeId): string {
  return BIOME_BATTLE_MUSIC[biome] ?? 'iron-curtain';
}
