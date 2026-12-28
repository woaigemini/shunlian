# 《坦克对战》初版发布视频 · 设计稿

> 状态：已定稿，暂不制作（方案存档）
> 版本：v2 · 2026-12-27
> 目标：抖音 / B站竖屏，30 秒，游戏官方风格发布视频

---

## 0. 决策记录

| 项 | 结论 | 说明 |
|---|---|---|
| 形态 | 视频 | 不是网页发布页；用于自媒体发布 |
| 平台 | 抖音 + B站竖屏 | 9:16 竖屏，1080×1920 |
| 时长 | 30 秒 | 完播率优先 |
| 旁白 | 无 | 坦克独白被否，避免拟人化尴尬 |
| 字幕 | 无 | 唯一文字为结尾品牌落版 |
| 创意 | 坦克第一视角 | 观众直接"成为" T/A-13 |
| 制作状态 | 暂不制作 | 本文件为存档方案 |

---

## 1. 创意核心

**片名：《T/A-13 · 第一视角》**

不"讲"一辆坦克的故事，而是让观众直接成为这辆坦克。

- 前 7 秒：第一人称舱内视角——装甲板透光、仪表亮起、炮管伸出；
- 中段：切到俯视跟随视角，但声音始终是坦克的"主观听觉"；
- 全程零旁白、零字幕，只靠画面因果 + 音效节奏推进；
- 唯一的文字是结尾的品牌落版。

**为什么能秒懂：** 装甲、炮管、履带、引擎声一出现，观众立刻知道"这是坦克"；发现敌人 → 瞄准 → 开炮 → 爆炸 → 胜利，因果链不需要任何解释。

**T/A-13 出处：** 游戏加载页 HUD 自带编号 `T/A-13`（见 `local.html` 加载界面），视频沿用该编号作为主角身份，形成游戏内彩蛋。

---

## 2. 30 秒竖屏分镜（1080×1920）

| # | 时间 | 画面 | 声音 | 叙事作用 |
|---|---|---|---|---|
| 01 | 0:00–0:03 | 游戏加载界面：TACTICAL SYSTEM BOOT / 坦克对战 TANK ARENA / 敌方装甲条（缓慢推近） | 电流声 → 引擎点火轰鸣 | 官方仪式感开场 |
| 02 | 0:03–0:06 | 游戏主界面：坦克对战 / 联机对战 / 人机对战 / 坦克展示（缓慢推近） | 菜单环境音 → 引擎点火过渡 | 展示游戏主界面 |
| 03 | 0:06–0:10 | 真实战斗录像：坦克驶出基地、镜头跟随推进 | 引擎低吼、履带、雷达扫描 | 真实运镜 |
| 04 | 0:10–0:14 | 真实战斗录像：炮塔转向、锁定敌方坦克 | 炮塔伺服、锁定提示 | 建立对抗 |
| 05 | 0:14–0:18 | 真实战斗录像：开火、弹道、命中 | 炮击、金属穿甲、爆炸 | 核心爽点 |
| 06 | 0:18–0:22 | 真实战斗录像：持续交火、战场推进 | 装甲撞击、警报 | 战斗升级 |
| 07 | 0:22–0:26 | 胜利结算：VICTORY 横幅与光芒 | 终局爆炸、胜利音效 | 情绪释放 |
| 08 | 0:26–0:30 | 落版：坦克对战 TANK ARENA / 最初版本 · 现已发布 / 瞬连 GAME DECK | BGM 收束、落板重音 | 品牌记忆 |

### 讲解与字幕文案（2026-12-27 定稿）

> 口吻：官方介绍，客观讲解；不使用坦克内心独白或拟人台词。

| 镜头 | 讲解（云健男声） | 字幕主行 | 字幕副行 |
|---|---|---|---|
| 01 | 这是坦克对战。 | 坦克对战 TANK ARENA | 最初版本 · 现已发布 |
| 02 | 选择战场，即刻出战。 | 选择战场 · 即刻出战 | 联机对战 / 人机对战 |
| 03 | 七张主题战场，从沙漠到雪原。 | 7 张主题战场 | 沙漠 · 雪原 · 火山 · 城市 · 霓虹 · 未来 · 平原 |
| 04 | 底盘、炮塔、主武器，自由配装。 | 自由配装 | 底盘 · 炮塔 · 主武器 · 探测器 |
| 05 | 真实弹道，真实穿深。 | 真实弹道 · 真实穿深 | 可破坏墙体 · 基地攻防 |
| 06 | 摧毁敌方基地核心，赢下战斗。 | 摧毁敌方基地核心 | 赢下战斗 |
| 07 | 支持浏览器 P2P 联机，无需服务器。 | 1v1 P2P 联机 | 浏览器直连 · 无需服务器 |
| 08 | 坦克对战，最初版本，现已发布。 | （落版卡自带文字，不重复显示） | — |

### 备选开场（如第 1 秒留存不足）

黑屏 → 一声炮响 + 白闪 → 慢动作穿甲弹划过画面 → 倒叙回舱内启动。用于 A/B 测试抖音前 3 秒留存。

---

## 2.1 运镜设计（2026-12-27 追加）

统一原则：所有镜头运动使用 ease-in-out 缓动（`1-cos` 曲线），避免机械匀速；单镜头 3–4 秒；运动幅度控制在 6%–16% 缩放，画面始终稳定不晃。

| 镜头 | 运镜方式 | 起 → 止 | 时长 | 目的 |
|---|---|---|---|---|
| 01 装甲透光 | 缓慢推近（dolly in）+ 轻微上移 | 缩放 1.00→1.16，Y −2% | 4s | 镜头贴近装甲缝隙，制造苏醒悬念 |
| 02 舱内 POV | 推近 + 下移（dolly in / tilt down） | 缩放 1.00→1.07，Y +1.8% | 4s | 视线从舱盖聚焦到窗外战场 |
| 03 战斗开始 | 纵向摇移 + 轻微拉远（tilt down / dolly out） | 缩放 1.14→1.08，Y +12%→+67% | 4s | 从 ENGAGE 横幅摇到战场主体 |
| 04 胜利 | 缓慢拉远（dolly out） | 缩放 1.12→1.00 | 4s | 从横幅细节拉到全景，释放情绪 |
| 05 落版 | 缓慢推近标题（dolly in） | 缩放 1.00→1.06，Y −1.2% | 4s | 品牌收束 |
| 实机镜头（驶出/遭遇/开炮/反击） | 游戏内摄像机跟随 + 后期 7% 推拉 | 视素材定 | 2–4s | 保持第一视角临场感 |

实现：2× 分辨率源图（2160×3840）→ ffmpeg `zoompan` 缓动表达式 → 1080×1920@30fps。

预览：`camera/preview-camera-9x16.mp4`（20 秒，1080×1920，含 BGM）。

运镜参数（`e=(1-cos(PI*on/119))/2`，`on` 为输出帧号，119 对应 4 秒末帧）：

| 镜头 | z | x | y |
|---|---|---|---|
| 01 | `1+0.16*e` | 居中 | 居中 − `ih*0.02*e` |
| 02 | `1+0.07*e` | 居中 | 居中 + `ih*0.018*e` |
| 03 | `1.14-0.06*e` | 居中 | `(ih-ih/zoom)*0.12+(ih-ih/zoom)*0.55*e` |
| 04 | `1.12-0.12*e` | 居中 | 居中 |
| 05 | `1+0.06*e` | 居中 | 居中 − `ih*0.012*e` |

---

## 3. 竖屏构图原则

游戏原生为 16:9 俯视画面，竖屏不简单裁中间，采用"纵向上中下三段式"：

```
┌──────────────┐
│  敌方 / 目标   │  ← 敌人从上方进入，形成纵向对峙
│              │
│   战场主体    │  ← 坦克放画面下 1/3
│              │
│  HUD：装甲/弹药 │  ← 底部保留关键状态
└──────────────┘
```

- 录制源使用 2560×1440 或 4K，后期裁成 1080×1920，保证清晰度；
- HUD 精简：顶部保留基地血条 + 雷达小地图，底部保留装甲状态，去掉暂停/重置等操作按钮；
- 关键帧加轻微推拉（Ken Burns），避免静态感；
- 转场：装甲板滑动、雷达扫描、炮击白闪。

---

## 4. 声音设计（无旁白的关键）

声音承担 80% 的叙事：

| 时间 | 声音 | 观众理解 |
|---|---|---|
| 0–3s | 电流 → 引擎点火 | "它醒了" |
| 3–6s | 履带启动、风沙 | "它在前进" |
| 11–16s | 炮塔伺服 + 锁定"滴" | "发现敌人" |
| 16–20s | 炮击 + 穿甲 + 爆炸 | "开打了" |
| 20–27s | 警报 + 终局爆炸 + 胜利音 | "赢了" |

### 4.1 素材清单（均来自游戏内置资源）

| 用途 | 文件 |
|---|---|
| 主 BGM | `public/assets/maps/battle-redesign/sandstorm-overdrive.mp3` |
| 终局 BGM | `public/assets/maps/battle-redesign/endgame-protocol.mp3` |
| 引擎启动 | `public/assets/chassis/audio/medium-tank-start.mp3` |
| 引擎行驶循环 | `public/assets/chassis/audio/medium-tank-drive-loop.mp3` |
| 履带/机动 | `public/assets/chassis/audio/medium-tank-motion-loop.mp3` |
| 炮塔转向 | `public/assets/weapons/audio/standard-cannon-traverse-loop.mp3` |
| 主炮开火 | `public/assets/weapons/audio/standard-cannon-fire-single.mp3` |
| 主炮装填 | `public/assets/weapons/audio/standard-cannon-reload.mp3` |
| 基地警报 | `public/assets/base/audio/base-alarm-loop.mp3` |
| 基地被毁 | `public/assets/base/audio/base-destroyed.mp3` |
| 胜利音效 | `public/assets/outcome/audio/victory-fanfare.mp3` |
| 沙漠环境音 | `public/assets/maps/audio/desert-ambient.mp3` |

> 所有路径相对 `games/tank-arena/`。若标准炮音频文件名有差异，以 `public/assets/weapons/audio/` 下实际文件为准。

### 4.2 混音标准

- 旁白：无
- BGM 音量：-8dB 左右，战斗段推高
- 响度：ffmpeg `loudnorm=I=-16:TP=-1.5:LRA=11`
- 结尾 3 秒 BGM 收束 + 落板重音

### 4.3 BGM 切换（2026-12-27 实现）

| 时间段 | BGM | 用途 |
|---|---|---|
| 0–6s | `menu/audio/home.mp3`（-12dB） | 开场 / 舱内准备，低音量氛围 |
| 6–22s | `maps/battle-redesign/sandstorm-overdrive.mp3`（-8dB） | 真实战斗段，鼓点切入 |
| 22–30s | `maps/battle-redesign/endgame-protocol.mp3`（-8dB） | 胜利 / 落版，终局收束 |

切换点均做 0.8s 淡入淡出，避免硬切。

---

## 5. 制作管线

沿用 `.video/` 已验证的流程（旧版《瞬连》演示视频 96 秒，1280×720@30fps，TTS + BGM + ffmpeg 合成）：

1. **游戏侧小改动**：`games/tank-arena/src/beta/main.ts` 增加 `demo=1` 分支——跳过车库选择、固定标准中型坦克、单地图（desert）、简单 AI，方便录制；
2. **实机录制**：Puppeteer 26.3（已安装于根 `node_modules`）+ Chrome，注入键鼠事件控制坦克移动 / 瞄准 / 开火，CDP 截帧；
3. **POV 开场与落版**：HTML 制作 1080×1920 素材（沿用 `.video/card-intro.html` 模式，换成游戏蓝青配色）；
4. **音频**：游戏原声 + BGM，ffmpeg 混音；
5. **合成输出**：ffmpeg 9.1（已安装），H.264 1080×1920 @30fps。

### 5.1 录制参数建议

- 视口：2560×1440（或 1920×1080 先出样片）
- 游戏内缩放：2×–3×（聚焦坦克）
- 战斗入口：`beta.html?demo=1&map=desert&botDifficulty=easy&botEnemies=1`
- 隐藏鼠标指针与调试按钮；录制前清空本地存档状态，保证画面干净

---

## 6. 发布配套

**标题（抖音 / B站竖屏）：**

> 第一视角坐进一辆坦克，是什么体验？｜《坦克对战》最初版本发布

**备选标题：**

- 「这辆坦克的第一次上战场，第一视角太真实了」
- 「T/A-13 的初战：30 秒第一视角」

**封面：** 竖版 1080×1920，坦克正面特写 + 大字「第一视角」+ 角标「T/A-13 · 最初版本」

**简介：**

> 《坦克对战》最初版本现已发布。七张战场、自由配装、真实弹道——浏览器打开即玩，不用下载。

**标签：** #独立游戏 #坦克 #第一视角 #游戏预告 #瞬连

---

## 7. 交付清单与排期

1. `坦克对战-初版发布-9x16.mp4`（30 秒竖屏主版，抖音/B站通用）
2. 封面图 1 张（1080×1920）
3. 发布文案包（标题 / 简介 / 标签）
4. 分镜脚本与素材时间轴

| 阶段 | 工作量 |
|---|---|
| demo=1 录制模式 | 0.5 天 |
| 实机录制 | 1 天 |
| 音频与合成 | 1 天 |
| 封面与平台适配 | 0.5 天 |
| **合计** | **约 3 天** |

---

## 8. 风险与备选

| 风险 | 应对 |
|---|---|
| 前 3 秒留存不足 | 使用备选开场（炮响 + 白闪倒叙），A/B 测试 |
| 游戏画面 HUD 太杂 | 录制时隐藏操作按钮，后期重新叠加简化 HUD |
| TTS 女声不搭 | 本方案已取消旁白，纯音效叙事 |
| 竖屏裁切丢信息 | 2560×1440 高分辨率源 + 关键区域跟踪 |
| 战斗录制不可控 | `demo=1` 固定参数 + 多次录制取最佳素材 |

---

## 附：已否决方案

- **坦克独白旁白版**：用户反馈"太尴尬"，改为无旁白、无字幕的纯视听叙事。
- **网页发布页版**：用户明确要视频形式，网页方案不采用。
---

## 9. 当前产出（2026-12-27）

| 类别 | 文件 |
|---|---|
| **最终成片（真实运镜版）** | `.video/tank-release/camera/30s-real/tank-arena-release-30s-final-9x16.mp4`（30s，1080×1920@30fps，加载界面开场 + 真实战斗录像 + 字幕 + 讲解 + 三段 BGM 切换） |
| 开场加载页 | `.video/tank-release/camera/loading/portrait@2x.png`（2160×3840） |
| 真实战斗录制 | `.video/tank-release/camera/battle-1080/`（449 帧原始录像 + `source-30fps.mp4`） |
| 真实战斗竖屏镜头 | `.video/tank-release/camera/30s-real/seg-03.mp4` ~ `seg-06.mp4` |
| 三段 BGM | `.video/tank-release/camera/30s-real/bgm-30s.wav`（home → sandstorm-overdrive → endgame-protocol） |
| 录制脚本 | `.video/tank-release/scripts/record-battle2.mjs` |
| **30 秒完整版（截图版）** | `.video/tank-release/camera/30s/tank-arena-release-30s-9x16.mp4`（30s，1080×1920@30fps，字幕 + 讲解 + 音效 + BGM） |
| 字幕文件 | `.video/tank-release/camera/30s/subs.ass` |
| 讲解配音 | `.video/tank-release/voice/01.mp3` ~ `08.mp3`、`voice/voice-track.wav` |
| 30s 分镜片段 | `.video/tank-release/camera/30s/seg-01.mp4` ~ `seg-08.mp4` |
| 30s 音效层 | `.video/tank-release/camera/30s/sfx-layer.wav` |
| 关键帧（1080×1920） | `.video/tank-release/art/01-ignition.png`、`02-cockpit.png`、`03-field.png`、`03-battle.png`、`05-fire.png`、`06-destroy.png`、`04-victory.png`、`05-endcard.png`、`cover.png` |
| 关键帧总览 | `.video/tank-release/art/keyframes-overview.jpg` |
| 2× 运镜源图（2160×3840） | `.video/tank-release/art/2x/` |
| 运镜预览视频 | `.video/tank-release/camera/preview-camera-9x16.mp4`（20s，1080×1920@30fps，含 BGM） |
| 音效层（20s WAV） | `.video/tank-release/camera/sfx-layer.wav` |
| 带音效预览视频 | `.video/tank-release/camera/preview-camera-sfx-9x16.mp4`（20s，1080×1920@30fps，BGM + 音效） |
| 音效时间轴 | `.video/tank-release/camera/check/sfx-timeline.png` |
| 音效生成脚本 | `.video/tank-release/scripts/make-sfx.sh` |
| 分镜片段 | `.video/tank-release/camera/seg-01.mp4` ~ `seg-05.mp4`（各 4s） |
| 运镜首末帧对比 | `.video/tank-release/camera/check/camera-compare.jpg` |
| 美术源文件（可改） | `.video/tank-release/art/*.html` |
| 截图脚本 | `.video/tank-release/scripts/shot.mjs`、`shot-2x.mjs` |
---

## 10. 1.2.0 新内容短片（2026-12-28）

游戏 1.2.0 带来本地版、神经网络 AI、平局结局、触屏控制、昵称系统等更新，新增一支 14 秒竖屏新内容短片，与主发布视频配套发布。

### 10.1 分镜与字幕

| # | 时间 | 画面 | 字幕主行 | 字幕副行 | 讲解 |
|---|---|---|---|---|---|
| 01 | 0–3s | 本地版移动端主界面（推近） | 本地版 · 仅人机对战 | 手机也能玩 | 本地版，手机也能玩。 |
| 02 | 3–7s | 神经网络 AI 配置界面（推近） | 5 种神经网络 AI | 越打越强 | 五种神经网络 AI，会自己学习。 |
| 03 | 7–10s | 平局结局 DRAW 美术（拉远） | 新增平局结局 | 势均力敌 · DRAW | 新增平局结局。 |
| 04 | 10–14s | 1.2.0 品牌落版（推近） | （落版卡自带文字） | — | 坦克对战 1.2.0，本地版上线。 |

### 10.2 BGM 与音效

- 0–7s：`menu/audio/home.mp3`（-12dB）
- 7–14s：`maps/battle-redesign/sandstorm-overdrive.mp3`（-8dB）
- 音效：UI 点击 / 阶段滴答 / 神经网络光效 / 平局号角 / 金属落板
- 讲解：云健男声 4 句；响度 -18.2dB / 峰值 -1.5dB

### 10.3 产出

| 类别 | 文件 |
|---|---|
| 1.2.0 新内容短片 | `.video/tank-release/camera/new-content/tank-arena-1.2-newcontent-14s-9x16.mp4`（14s，1080×1920@30fps） |
| 新内容关键帧 | `.video/tank-release/art/new-neural.png`、`new-draw.png`、`new-endcard.png` |
| 移动端截图 | `.video/tank-release/camera/new-content/mobile-local.png`、`mobile-bot.png` |

### 10.4 发布标题建议

- 主标题：**《坦克对战》1.2.0：本地版上线，AI 会自己学习了**
- 备选：**手机也能打坦克了｜1.2.0 本地版 + 神经网络 AI**
- 备选：**七张地图，一辆坦克，零个服务器（1.2.0 更新版）**