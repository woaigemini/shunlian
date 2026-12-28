/**
 * 瞬连 · 游戏目录
 *
 * 平台只负责「展示与启动」，不介入游戏内部逻辑。
 * 新增游戏：在 GAME_CATALOG 追加一条，并把构建产物放进 games/<id>/ 下即可。
 * 更新游戏：同步修改 version / updated / changelog，平台会自动渲染版本记录。
 */
export const GAME_CATALOG = [
  {
    id: 'tank-arena',
    name: '坦克对战',
    en: 'TANK ARENA',
    mark: '坦',
    version: '1.2.0',
    summary: '自由组装底盘、炮塔与武器，在七张主题战场里攻破敌方基地。',
    description:
      '一款俯视视角的 2D 坦克战术游戏。七大主题战场、底盘 / 炮塔 / 武器自由配装、四档 AI 难度，以及完整的基地攻防与生存玩法。提供纯本地版（仅人机对战，无需联网）与 P2P 联机版（两名玩家浏览器直连 1v1）。',
    entry: 'games/tank-arena/menu.html',
    onlineEntry: 'games/tank-arena/menu.html?screen=online',
    localEntry: 'games/tank-arena/local.html',
    accent: '#38bdf8',
    accentSoft: 'rgba(56, 189, 248, 0.16)',
    tags: ['1v1 实时对战', '7 张主题战场', '四档 AI 难度'],
    modes: '单人 · 本地版（独立页） / 双人 · 房间对战',
    updated: '2026-12-27',
    updatedLabel: '2026.12.27',
    features: [
      ['战场', '七张主题地图：沙漠、雪原、火山、城市、霓虹、未来与平原。'],
      ['配装', '底盘、炮塔、主武器与探测器自由组合，出击前在坦克库内调整。'],
      ['战斗', '真实弹道、穿深与范围伤害；摧毁敌方基地核心即可获胜。'],
      ['操作', 'WASD 驾驶、鼠标瞄准、左键开火、F 探测器扫描、P 暂停。'],
      ['档案', '本地账号系统保存配装与战绩，无需联网也能开战。'],
      ['本地版', '仅保留人机对战与车库，不加载联机模块；从瞬连以独立标签页打开，联机需要联网使用联机版。'],
    ],
    controls: ['WASD 驾驶', '鼠标瞄准', '左键开火', 'F 探测', 'P 暂停', 'R 重置换'],
    changelog: [
      {
        version: '1.2.0',
        date: '2026-12-27',
        title: '本地版',
        notes: [
          '新增纯本地版入口：仅人机对战，不加载联机模块',
          '单人模式在新标签页打开本地版，与瞬连界面分离',
          '联机对战直接进入坦克对战联机页面',
          '本地界面明确提示联机需要联网',
          '本地启动器修复音频 MIME 与播放链路',
        ],
      },
      {
        version: '1.1.0',
        date: '2026-12-26',
        title: '联机对战版',
        notes: [
          '新增 P2P 联机对战：随机匹配 / 房间码',
          'WebRTC 直连 + 输入锁步，双方本地渲染',
          '接入瞬连游戏库，支持一键启动与返回',
        ],
      },
      {
        version: '1.0.0',
        date: '2026-12-12',
        title: '正式版上线',
        notes: ['完整 HUD、战术雷达与音频系统', '本地账号与战绩存档'],
      },
    ],
    art: 'tank',
  },
]

/** 按 id 查找游戏 */
export function getGame(id) {
  return GAME_CATALOG.find(game => game.id === id) || null
}

/** 精选游戏（首页 Hero） */
export const FEATURED_GAME_ID = 'tank-arena'