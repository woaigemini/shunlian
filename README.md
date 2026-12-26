# 瞬连 · GAME DECK

> 浏览器即开的游戏库：先选游戏，再进入游戏自己的世界。内置《坦克对战》支持两人通过 WebRTC P2P 联机对战。
>
> 原作：**@woaigemini** · https://github.com/woaigemini · 修改后再分发请保留这一行署名。

---

## 它是什么

瞬连现在是一个**游戏进入前的整合界面（Launcher / Game Deck）**：

- 首页是游戏库：精选游戏主视觉、游戏卡片、版本号、更新记录；
- 点「游戏详情」可以看玩法、操作与版本日志；
- 点「联机对战」直接进入《坦克对战》的联机大厅；
- 点「单人模式」进入《坦克对战》的登录 / 主菜单，玩人机对战；
- 以后加入更多游戏，只需要往游戏目录里加一条记录。

《坦克对战》是当前内置的游戏内容，支持：

- 两个浏览器 P2P 直连，1v1 实时对战；
- 快速匹配（公共大厅）或 6 位房间码；
- 输入锁步 + 确定性战场模拟，双方本地渲染；
- 七张左右镜像对称战场、可破坏墙体、基地攻防、坦克库配装。

---

## 快速开始

```bash
npm install
npm run dev      # http://localhost:5173
```

`predev` 会先构建 `games/tank-arena`，因为它属于独立子应用。

构建：

```bash
npm run build
```

构建流程：

1. `build:source`：生成整站源码包和交接单；
2. `build:sdk`：生成 `public/sdk/shunlian-net.js(.min.js)`；
3. `build:games`：构建 `games/tank-arena/` 到 `public/games/tank-arena/`；
4. `vite build`：输出纯静态 `dist/`。

---

## 游戏库怎么新增游戏 / 更新版本

游戏目录唯一数据源：`src/games/catalog.js`。

```js
{
  id: 'tank-arena',
  name: '坦克对战',
  en: 'TANK ARENA',
  version: '1.1.0',          // 卡片 / 详情页自动显示
  updated: '2026-12-26',
  changelog: [...],           // 详情页版本记录
  entry: 'games/tank-arena/menu.html',
  onlineEntry: 'games/tank-arena/menu.html?screen=online',
  art: 'tank'
}
```

新增游戏：

1. 在 `games/<id>/` 放入独立游戏源码（或构建产物）；
2. 在 `GAME_CATALOG` 追加一条记录；
3. 在 `scripts/build-games.mjs` 的 `GAMES` 中登记；
4. 更新游戏自己的入口与版本记录。

平台 UI 会根据目录数据自动渲染卡片和详情，不需要改 `library.js`。

---

## 目录结构

```
src/
  main.js                    平台入口：游戏库 / 详情 / 启动子应用
  games/catalog.js           游戏目录（名称 / 版本 / 更新记录 / 入口）
  ui/library.js              GAME DECK 游戏库与详情界面
  ui/sound.js                界面音效引擎
  deck.css                   GAME DECK 视觉样式
  core/net/                  瞬连原联机内核（房间码 / presence / 配对）
games/
  tank-arena/                坦克对战完整源码（独立 Vite 子项目）
    menu.html                主菜单（登录 / 联机对战 / 人机 / 坦克库 / 设置）
    beta.html                战斗页（单人 / 联机共用）
    src/menuUi/onlineLobby.ts     联机大厅：快速匹配 + 房间码
    src/net/connect.ts            公共信令 / Trystero 房间连接
    src/net/onlineBattle.ts       战斗页 P2P 输入锁步
    src/game/sim.ts               确定性战斗模拟（纯逻辑，可 Node 测试）
    src/game/GameApp.ts           Canvas 渲染、输入、音频
  ...
scripts/
  build-games.mjs            构建 games/ 下的独立游戏到 public/games/
  pack-source.mjs            生成源码包
```

---

## 坦克联机原理（无服务器）

1. **公共信令**：使用瞬连同款 Trystero 链路（MQTT → Nostr 兜底），房间命名 `table-tank-arena-<code>` / 密码 `shunlian-room:tank-arena:<code>`，与瞬连原来的联机原理一致；
2. **快速匹配**：双方进入公共大厅 `lobby-v3-tank-arena`，通过 `hi / pair / pair-ok` 消息完成配对；
3. **房间码**：创建方生成 6 位码并等待，朋友输入同一码后双方自动进入战场；
4. **战斗同步**：双方运行同一套确定性 `GameSim`，固定 1/60 秒步长，输入提前 8 帧发送；地图和基地严格左右镜像对称，客机把远端输入做镜像换算；
5. **无服务器**：没有自建账号、数据库、匹配服务器或 TURN 中继；只有静态托管和公共信令。

---

## 已知边界

- 无 TURN：严格 NAT / 企业防火墙下可能直连失败，只提示，不中转；
- 联机为双方本地模拟 + 输入锁步，不防作弊，适合休闲对战；
- 公共信令不保证长期可用；正式产品建议自建信令与 TURN；
- 双方需要加载同一版本平台与游戏资源；
- 微信内置浏览器对 WebRTC 支持差，建议用系统浏览器。

---

## 开源协议

MIT。见 [LICENSE](./LICENSE)。
