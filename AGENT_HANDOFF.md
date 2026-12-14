# AGENT_HANDOFF · 瞬连联机网页技术交接单

> 读者是编码 Agent，不是终端用户。人话版见 [README.md](./README.md)。
>
> 原作：**@woaigemini** · https://github.com/woaigemini · 修改后再分发请保留这一行署名。
>
> 接手前必须先读：本文件、`src/core/net/session.js`、`src/ui/match-shell.js`、`src/main.js`。

---

## 0. 操作规范（先读）

1. **保持分层**：`src/core/net` 不理解任何游戏规则；游戏插件不直接碰信令、房间和 DataChannel。
2. **不要破坏公开契约**：`createSession()` 的返回结构同时被应用和 SDK 使用；改它必须同步 `src/sdk/index.js`。
3. **新增游戏只加目录**：`src/games/<id>/` 实现插件，在 `src/games/registry.js` 注册；不要改内核。
4. **协议变更必须升版本**：房间命名、presence/配对/对局消息结构变更时，同步修改 `ROOM_SCHEMA`（当前 `v3`），否则新旧客户端会串房或静默失配。
5. **本地插件必须自包含**：不能有任何 `import`；UI 外壳通过 `ctx.createShell` 注入。
6. **验证先于交付**：至少跑通“双窗口房间码同步 + 随机匹配 + 构建成功”，清单见第 12 节。
7. **不要提交构建产物**：`dist/`、`public/sdk/`、`public/download/`、`public/games/` 均由构建生成，已在 `.gitignore`。
8. **不要使用作者的演示地址**：README 里的线上地址只用于演示。Fork 后必须部署到自己的域名，不要把作者地址写进代码、模板、SDK、游戏配置或 Agent 指令；本地游戏和 SDK 也不得热链作者站点。
9. **不引入后端**：本项目的定位是**无服务器的回合制联机**。不要为了"支持实时动作对战"新增自建信令、TURN 中继或权威服务器——那属于另立项目。当前架构的能力边界写在 README「已知边界」和首页「边界与建议」，改文案可以，改架构方向不行。
10. **保留来源署名**：`src/core/origin.js` 的 `ORIGIN`、首页页脚、SDK 顶部注释、游戏模板头注释、README 与本文件开头的署名行，都指向原作者。修改、Fork 或再分发时不得删除，也不得改成别人的名字。

---

## 1. 产品与范围

无服务器的浏览器 P2P 联机网页。核心能力：

- 公共大厅随机匹配陌生人；
- 6 位房间码 + 邀请链接；
- 对局人数由游戏插件的 `capacity` 决定（内置井字棋 2 人：三局两胜、每步 20 秒、AI 降级）；
- 对局中有人退出或掉线：30 秒宽限期内回来可取消判负、继续原局；超时才判负并由 AI 接管；
- 房主迁移：留下的一方自动成为房主，回来的一方作为客方恢复；
- 游戏插件化，支持运行时导入本地 `.js` 插件；
- 独立联机 SDK 单文件，可接入任意浏览器游戏。

不在范围内：账号体系、持久化战绩、排行榜、观战、超过 2 人的对局、服务端反作弊，以及需要权威判定/回滚同步的实时动作对战。

---

## 2. 技术栈与环境

| 项 | 值 |
|---|---|
| 构建 | Vite 8 |
| 前端 | 原生 JavaScript，无框架，ESM |
| 实时 | Trystero 0.27（`@trystero-p2p/mqtt`、`@trystero-p2p/nostr`） |
| 传输 | WebRTC DataChannel（DTLS 加密） |
| 后端 | 无。仅静态托管 |
| Node | >= 22 |
| 打包 SDK / 插件 | esbuild |
| 源码包 | adm-zip（构建期） |

---

## 3. 命令

```bash
npm install
npm run dev        # Vite 开发服务器
npm run build      # build:source -> build:sdk -> vite build
npm run preview    # 预览 dist
npm run build:source   # 只生成整站源码包 + 交接单
npm run build:sdk      # 只生成 public/sdk/shunlian-net.js(.min.js)
```

`npm run build` 输出：

```
dist/
  index.html
  assets/index-*.js
  assets/index-*.css
  game-template.js
  sdk/shunlian-net.js
  sdk/shunlian-net.min.js
  download/shunlian-source.zip
  download/AGENT_HANDOFF.md
```

---

## 4. 文件地图

```
index.html                    页面骨架、背景层、#app、#toaster
src/main.js                   编排：路由、会话生命周期、导入、交接、构建视图上下文
src/core/net/
  signaling.js                APP_ID、STUN、MQTT→Nostr 降级、connectRoom
  session.js                  createSession：presence、三段配对、消息路由、ping、leave
  rooms.js                    lobbyRoom / roomIdForCode / passwordForCode / ROOM_SCHEMA
  code.js                     房间码字符集、normalizeCode、makeCode、inviteLink、parseInviteRoute
  index.js                    内核统一出口
src/games/
  registry.js                 游戏列表、注册/注销、locate、契约注释
  tic-tac-toe/
    index.js                  插件描述（name/icon/tagline/badge/rules）
    rules.js                  胜负判定、minimax、AI 随机性
    match.js                  host 权威对局引擎（三局两胜、超时、再来一局）
    view.js                   棋盘渲染（消费 ctx.createShell）
src/ui/
  home.js                     首页四区、匹配页、等待房页
  match-shell.js              联机对局外壳（玩家卡/比分/RTT/计时/聊天/遮罩）
  toast.js                    轻提示
src/sdk/index.js              connectGame 封装 + 内核导出
styles.css                    全站样式（含四区布局）
scripts/
  pack-source.mjs             生成 public/download/shunlian-source.zip
  agent-handoff.md            （旧副本，构建不再使用；以根目录 AGENT_HANDOFF.md 为准）
public/game-template.js       可导入的本地游戏模板（抢 21）
README.md                     人话版说明
AGENT_HANDOFF.md              本文件
LICENSE                       MIT
```

---

## 5. 架构不变量

1. **单向依赖**：`main → core/net`，`main → games`，`games → (无外部)`。内核不得 import 任何 `games/*` 或 UI。
2. **游戏插件无 import**：内置插件允许相对 import 自己的文件；本地导入插件必须单文件自包含。
3. **host 权威**：所有对局状态由 host 计算并广播；guest 只发意图，不本地推进状态。
4. **房间按游戏隔离**：`gameId` 进入房间名，不同游戏不会互相匹配。
5. **身份一次性**：`identity: 'none'`，每个标签页一个临时身份，不写 IndexedDB。
6. **对局消息统一 action**：Trystero action 名固定为 `net`，靠 `t` 字段区分类型。

---

## 6. 联机内核

### 6.1 信令

顺序尝试：

1. MQTT：`wss://broker.emqx.io:8084/mqtt`、`wss://broker.hivemq.com:8884/mqtt`、`wss://test.mosquitto.org:8081/mqtt`
2. Nostr：默认公共 relay

判定标准：`getRelaySockets()` 中存在 `readyState === 1` 的 WebSocket，才认为通道可用；否则 4.5 秒后切下一路。`room.ready` 只代表本地身份/房间初始化完成，不代表中继可用。

### 6.2 房间命名

| 模式 | roomId | 密码 | 人数上限 |
|---|---|---|---|
| 随机大厅 | `lobby-v3-<gameId>` | 无 | 128 |
| 房间码 | `table-<gameId>-<code>` | `shunlian-room:<gameId>:<code>` | 游戏 `capacity`（井字棋 2） |

`ROOM_SCHEMA = 'v3'`。改命名规则必须升版本。

### 6.2.1 容量、重连与房主迁移

- 每个游戏声明 `capacity`（2-8，默认 2）；房间码房间按它限制，公共大厅固定 128（大厅不是牌桌）。
- 加入时由新来的一方自检：`peers.size + 1 > capacity` 且自己比房间里的 peer 更晚进入时，主动退出并触发 `onRoomFull`；不会踢已经在房间里的玩家。
- 对端离开时 `handleLeave` **不立即判负**：把配对写入 `departed`，清空 `paired`，暂停 `seeking`，触发 `onPeerAway`。
- 重连：presence 与配对消息都带 `resumeToken`；`onPresence` 发现 token 等于 `departed.token` 时回 `resume-ok` 并 `adopt(..., {resumed: true, host: true})`；回来的一方收到 `resume-ok` 后 `adopt(..., {resumed: true, host: false})`。
- 应用层有 30 秒宽限期：期间显示等待重连遮罩；回来则取消判负、恢复对局；超时或点“立即判负”后调用 `dropDeparted()`，判离开者负，2.6 秒后 AI 接管。
- 房主迁移：留下的一方在恢复时强制为 host；回来的一方强制为 guest。若留下的一方原本是 guest，`restore(state, {swap: true})` 交换比分、回合、胜负和棋盘 X/O。
- 新对手配对成功时 `startP2PGame` 销毁 AI 对局并接管；AI 对局期间房间始终开放。

### 6.3 presence 与配对

presence：每 2 秒广播 `{t:'p', nick, st:'idle'|'seeking'|'busy'}`，peer 记录 9 秒过期。

配对状态机：

| 步骤 | 发送方 | 消息 | 接收方行为 |
|---|---|---|---|
| 1 | 字典序最小 peerId | `pr` | 若空闲则回 `pa`，进入 half-pair（尚未开局） |
| 2 | 发起方 | `pf` | 发起方收到 `pa` 后先 `adopt` 再发 `pf` |
| 3 | 响应方 | — | 收到 `pf` 才 `adopt`，双方进入对局 |
| 失败 | 任意 | `pn` | 取消挂起请求，重新竞选 |
| 超时 | 发起方 | — | 2.6 秒未收到 `pa` 则放弃；half-pair 4.2 秒未收到 `pf` 则回退 |

编号规则：只允许 `selfId < 最小候选 peerId` 的一方发起，保证收敛。
`adopt` 后：`seeking=false`，广播 `busy`，停止心跳，触发 `onPaired({peerId, nick, host})`。

### 6.4 对局消息

| 类型 | 方向 | 载荷 | 说明 |
|---|---|---|---|
| `g:state` | host → guest | `{t, s:{...}}` | 权威状态全量快照 |
| `g:move` | guest → host | `{t, cell, round}` | 井字棋落子；`round` 用于拒绝换局后的陈旧消息 |
| `g:pick` | guest → host | `{t, n}` | 本地模板“抢 21”的操作 |
| `g:rematch` | guest → host | `{t}` | 请求再来一局；host 收到即重置 |
| `g:chat` | 双向 | `{t, text}` | 20 字以内快捷语 |

井字棋状态结构：

```js
{
  round, scores: {host, guest},
  board: Array(9),          // '' | 'X' | 'O'
  turn: 'host' | 'guest',
  status: 'playing' | 'round-ended' | 'match-over',
  roundWinner: 'host' | 'guest' | 'draw' | null,
  matchWinner: 'host' | 'guest' | 'draw' | null,
  line: number[] | null,
  remaining: number,        // 发送瞬间的剩余毫秒
  seq: number
}
```

host 每 160ms tick 一次：超时判负、回合间隔 2.6 秒后开下一局、后台标签页恢复时补结算。

---

## 7. 游戏插件契约

```js
export default {
  id, name, icon, tagline, badge, rules,
  capacity: 2,        // 一局最多几人，2-8
  supportsAI: true,   // false 时平台不会自动 AI 接管
  createMatch({role, isAI, send, onState, onTick, onEvent}) {},
  createView(root, ctx) {}
}
```

### createMatch

| 参数 | 说明 |
|---|---|
| `role` | `'host'` / `'guest'` |
| `isAI` | host 本地驱动 AI 对手时为 true |
| `send(msg)` | 发给对端（内核负责房间和直连） |
| `onState(state)` | 权威状态变化时渲染 |
| `onTick(remainingMs)` | 回合计时 |
| `onEvent(event)` | `round-start` / `round-end` / `match-over` / `rematch-wait` |

返回：`{start, receive, localMove, requestRematch, destroy, getState?, restore?}`。
`isAI: true` 是平台的 AI 接口：游戏插件自己决定机器人怎么走，平台只负责在对手离开时用同一套规则本地开局。
`restore(snapshot, {swap})` 可选：房主迁移时恢复上一次状态；`swap` 表示 host/guest 身份对调，游戏需自行交换比分、回合和棋子标记。没有实现 `restore` 的游戏会在重连后重开一局。

### createView

`ctx` 包含：

- `role`、`nickname`、`opponentNick`、`mode`、`gameName`；
- `createShell({turnMs})`：返回联机对局外壳；
- `onMove(payload)`：玩家操作，主程序转给 `createMatch.localMove`；
- `onPhrase`、`onRematch`、`onLeave`、`onAI`、`onWait`、`onForfeit`。

外壳 API：

| 方法 | 作用 |
|---|---|
| `stage` | 挂载棋盘的 DOM 元素 |
| `setScores(my, opp)` | 比分条（2 格） |
| `setActive('me'|'opp'|null)` | 高亮当前回合玩家 |
| `setTurnText(text)` | 回合提示 |
| `setRound(text)` | 局数标签 |
| `setRemaining(ms, total)` | 计时条 |
| `setRTT(ms)` | 延迟显示 |
| `flash(text)` | 棋盘中央浮动提示 |
| `showOverlay(html)` | 结算遮罩，内部绑定 `[data-act]` |
| `closeOverlay()` | 关闭遮罩 |
| `pushChat(text, self)` | 气泡 |
| `opponentLeft()` | 宽限期结束后的判负遮罩：显示“本局判你获胜”，提供 AI 接管 / 等待新对手 |
| `opponentAway(deadline)` | 30 秒等待重连遮罩，带倒计时和“立即判负” |
| `waitForOpponent()` | 房间保留、等待新对手的遮罩 |

`[data-act]` 支持：`rematch` / `home` / `ai`。

返回：`{setState, setRemaining, setRTT, onEvent, pushChat, opponentLeft, opponentAway, waitForOpponent, destroy}`。

参考实现：`src/games/tic-tac-toe/`、`public/game-template.js`。

---

## 8. 本地游戏导入

1. 首页 `#gameFile` 选择 `.js` / `.mjs`；
2. 读取文本，`SHA-256` 取前 4 字节生成 `local-<8hex>`；
3. `Blob` + `URL.createObjectURL` + `import()` 执行；
4. 校验 `default` 导出、`createMatch`、`createView`；
5. 覆盖 `id` 为内容哈希，`local: true`；
6. 注册进 registry，源码写入 `localStorage['shunlian.localgames.v1']`；
7. 上限：单文件 300KB，最多 5 个，总量约 420KB；刷新后自动恢复。

约束：双方必须导入同一份文件（同一哈希）才会进入同一房间；未加载对应插件时打开邀请链接，会提示后回首页。

---

## 9. 独立 SDK

`src/sdk/index.js` 导出：

```js
connectGame({gameId, nickname, mode, code, autoSeek, handlers}) -> Promise<Net>
```

返回对象 = `createSession` 的全部成员 + `{gameId, mode, code, inviteLink()}`。

handlers：`onChannel` / `onPeers` / `onPaired` / `onMessage` / `onPeerLeave` / `onError`。

构建：esbuild 打包为 ESM 单文件，与应用共用 `core/net`，协议不会分叉。

---

## 10. UI 结构

首页为四区工作台（`src/ui/home.js` + `styles.css`）：

| 区 | class | 内容 |
|---|---|---|
| 01 选择游戏 | `.zone-games` | 游戏卡、导入本地游戏 |
| 02 你的身份 | `.zone-identity` | 昵称、本地身份说明 |
| 03 开始联机 | `.zone-play` | 随机匹配 / 房间码，视觉重点 |
| 04 交给 Agent | `.zone-handoff` | 整站源码包、交接单 |

桌面两列（`>=760px`）：01、04 通栏，02/03 并排；移动端单列。
对局外壳 `src/ui/match-shell.js`，棋盘由游戏插件挂到 `shell.stage`。

---

## 11. 已知约束

- 无 TURN；严格 NAT 下直连失败，只提示不中转。
- 大厅全网状连接，适合小规模。
- 微信内置浏览器 WebRTC 支持差，已提示。
- 同局重连依赖 30 秒宽限期和本机 localStorage 中的房间 token；换设备、清缓存或超时后无法恢复原局，判负并由 AI 接管。
- 当前配对仍是 1v1：`capacity` 只控制房间准入；capacity > 2 的游戏需要额外的分组/座位逻辑才能真正多人同局。
- 公共信令不保证长期可用。
- 房间/协议变更必须升 `ROOM_SCHEMA`，否则新旧客户端不兼容。

---

## 12. 验收清单

1. 两个独立窗口：房间码配对成功，落子双向同步；
2. 两个窗口同时随机匹配，成功配对；
3. 15 秒无人匹配出现 AI 入口，能完整打完；
4. 导入 `public/game-template.js`，出现“抢 21”，双方导入同一文件能联机；
5. `npm run build` 成功，`dist/` 可直接静态部署；
6. 首页四区在桌面和手机宽度下都不溢出，主 CTA 明显；
7. 源码包下载可解压，`AGENT_HANDOFF.md` 在包内；
8. 控制台无阻断性报错；
9. 对局中关闭一方：另一方看到“本局判你获胜”，2.6 秒内 AI 接管，房间仍可被第三人加入；
10. 游戏声明 `capacity: 2` 时，第三人加入被拒绝，前两人对局不受影响；
11. 对局中一方返回首页，另一方看到“等待对手重连”；30 秒内重新打开邀请链接，原棋盘恢复、比分保留、落子同步；
12. 房主先离开再回来：留下的一方升为房主，回来的一方成为客方，棋盘 X/O 和比分正确交换。

---

## 13. 常见改动配方

| 目标 | 改动点 |
|---|---|
| 新增游戏 | `src/games/<id>/` + `registry.js`；无需动内核 |
| 改匹配规则 | `core/net/session.js` |
| 改房间码/链接 | `core/net/code.js`、`rooms.js`，升 `ROOM_SCHEMA` |
| 换信令/加 relay | `core/net/signaling.js` |
| 改首页布局 | `ui/home.js` + `styles.css` 四区 |
| 改对局外壳 | `ui/match-shell.js` |
| 改 SDK | `src/sdk/index.js`，重跑 `build:sdk` |
| 改交接单 | 根目录 `AGENT_HANDOFF.md`，重跑 `build:source` |
