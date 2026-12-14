import {normalizeCode} from '../core/net/code.js'
import {ORIGIN} from '../core/origin.js'

export function showHome(root, options) {
  const {
    games,
    selectedGameId,
    onSelectGame,
    nickname,
    initialCode = '',
    onNickChange,
    onShuffle,
    onRandom,
    onJoin,
    onCreate,
    onImport,
    hasLocalGames = false,
    onClearLocal,
    onCopyHandoff
  } = options

  const selectedGame = games.find(game => game.id === selectedGameId) || games[0]

  root.innerHTML = `
    <main class="shell home-shell">
      <header class="brand">
        <div class="brand-mark">瞬</div>
        <div class="brand-text">
          <h1>瞬连</h1>
          <p>无服务器 · 浏览器直连 · 和陌生人开一局</p>
        </div>
        <span class="chip idle"><i></i>WebRTC · P2P</span>
      </header>

      <div class="home-layout">
        <section class="zone zone-games">
          <header class="zone-head">
            <span class="zone-no">01</span>
            <div class="zone-heading">
              <h2 class="zone-title">选择游戏</h2>
              <p class="zone-sub">游戏是插件，联机能力由内核提供</p>
            </div>
          </header>

          <div class="game-picker" role="radiogroup" aria-label="选择游戏">
            ${games
              .map(
                game => `
                <button
                  class="game-card ${game.id === selectedGame.id ? 'active' : ''} ${game.local ? 'local' : ''}"
                  data-game="${game.id}"
                  type="button"
                  role="radio"
                  aria-checked="${game.id === selectedGame.id}"
                >
                  <span class="game-icon">${escapeHtml(game.icon)}</span>
                  <span class="game-info">
                    <strong>${escapeHtml(game.name)}</strong>
                    <small>${escapeHtml(game.tagline)}</small>
                  </span>
                  <span class="game-badge">${escapeHtml(game.local ? `本地 · ${game.badge}` : game.badge)}</span>
                </button>
              `
              )
              .join('')}
            <button class="game-card import-card" id="importBtn" type="button">
              <span class="game-icon">+</span>
              <span class="game-info">
                <strong>导入本地游戏</strong>
                <small>选择一个 .js 插件文件</small>
              </span>
              <span class="game-badge">本地</span>
            </button>
            <input type="file" id="gameFile" accept=".js,.mjs" hidden />
          </div>
          <p class="micro left">导入的 .js 会在浏览器里执行，只导入你信任的文件。</p>
        </section>

        <section class="zone zone-identity">
          <header class="zone-head">
            <span class="zone-no">02</span>
            <div class="zone-heading">
              <h2 class="zone-title">你的身份</h2>
              <p class="zone-sub">只存在这个标签页，刷新即换</p>
            </div>
          </header>

          <label class="nick-row" for="nick">
            <span class="nick-label">代号</span>
            <span class="nick-field">
              <input id="nick" maxlength="8" autocomplete="off" spellcheck="false" value="${escapeHtml(nickname)}" />
              <button id="shuffle" class="icon-btn" type="button" title="换一个代号" aria-label="换一个代号">↻</button>
            </span>
          </label>

          <div class="identity-card">
            <div class="identity-avatar" id="identityAvatar">${escapeHtml(Array.from(String(nickname))[0] || '?')}</div>
            <div class="identity-meta">
              <strong id="identityName">${escapeHtml(nickname)}</strong>
              <span>临时身份 · 刷新即换</span>
            </div>
          </div>

          <ul class="identity-facts">
            <li>无需注册，不写账号数据库</li>
            <li>昵称只展示给对局的人</li>
          </ul>
        </section>

        <section class="zone zone-play">
          <header class="zone-head">
            <span class="zone-no">03</span>
            <div class="zone-heading">
              <h2 class="zone-title">开始联机</h2>
              <p class="zone-sub">随机找陌生人，或用房间码叫朋友</p>
            </div>
          </header>

          <div class="tabs" role="tablist">
            <button class="tab active" data-tab="random" role="tab" type="button">随机匹配</button>
            <button class="tab" data-tab="code" role="tab" type="button">房间码</button>
          </div>

          <div class="panel" data-panel="random">
            <p class="lead">进入公共大厅，和选择了同一款游戏的陌生人自动配对。</p>
            <button class="primary" id="randomBtn" type="button">开始随机匹配</button>
            <p class="micro">当前：${escapeHtml(selectedGame.name)} · ${escapeHtml(selectedGame.tagline)}</p>
          </div>

          <div class="panel hidden" data-panel="code">
            <p class="lead">输入对方给的 6 位房间码，或创建一个新房间。</p>
            <div class="code-row">
              <input
                id="codeInput"
                maxlength="6"
                placeholder="输入 6 位房间码"
                autocomplete="off"
                spellcheck="false"
                value="${escapeHtml(initialCode)}"
              />
              <button class="primary compact" id="joinBtn" type="button" ${initialCode.length === 6 ? '' : 'disabled'}>加入</button>
            </div>
            <button class="ghost" id="createBtn" type="button">创建房间并复制邀请链接</button>
            <p class="micro">邀请链接会携带游戏标识，对方打开后直接进入同一款游戏。</p>
          </div>
        </section>

        <section class="zone zone-handoff">
          <header class="zone-head">
            <span class="zone-no">04</span>
            <div class="zone-heading">
              <h2 class="zone-title">把整个网页交给你的 Agent</h2>
              <p class="zone-sub">整站源码包，或一份写给 Agent 的技术交接单</p>
            </div>
          </header>

          <div class="handoff-body">
            <p class="handoff-copy">源码包不含依赖与构建产物；解压后用 Trae 打开，粘贴交接单即可继续改。</p>
            <div class="handoff-actions">
              <a class="mini-btn strong" href="download/shunlian-source.zip" download>下载源码包</a>
              <button class="mini-btn" id="handoffBtn" type="button">复制交接单</button>
              <a class="mini-btn repo-btn" href="${ORIGIN.repo}" target="_blank" rel="noopener noreferrer">
                <span>打开原仓库</span>
                <span class="repo-arrow" aria-hidden="true">↗</span>
              </a>
            </div>
          </div>
        </section>
      </div>

      <section class="boundary" aria-label="边界与建议">
        <div class="boundary-head">
          <span class="boundary-tag">边界与建议</span>
          <span class="boundary-sub">作者不加服务器，以下是现状，够不够用由你判断</span>
        </div>
        <ul class="boundary-list">
          <li><b>传输</b>两个浏览器经 WebRTC 直连，对局数据不经过服务器；配对阶段借用公共 MQTT / Nostr 信令</li>
          <li><b>中转</b>没有 TURN；严格 NAT、企业防火墙或部分移动网络下直连失败，只提示失败，不中转</li>
          <li><b>状态</b>对局状态由参与方之一持有并广播给另一方，该方离开时按断线与重连规则处理</li>
          <li><b>判定</b>没有第三方裁判，双方状态互信</li>
          <li><b>同步</b>每次操作广播一次完整状态，不是逐帧同步</li>
          <li><b>建议</b>需要逐帧一致或独立判定的玩法，请自行补充同步与判定层</li>
        </ul>
      </section>

      <footer class="foot">
        <span>联机内核与游戏解耦</span>
        <span class="dot-sep"></span>
        <span>WebRTC 端到端加密</span>
        <span class="dot-sep"></span>
        <span>MIT License</span>
      </footer>

      <p class="demo-note">作者演示站 · 不提供公共托管 · Fork 后请部署到你自己的域名</p>

      <div class="home-links">
        <a href="game-template.js" download>下载游戏模板</a>
        <span class="dot-sep"></span>
        <a href="sdk/shunlian-net.js" download>下载联机 SDK</a>
        ${
          hasLocalGames
            ? '<span class="dot-sep"></span><button class="link-btn inline" id="clearLocal" type="button">清除本地游戏</button>'
            : ''
        }
      </div>

      <p class="origin">
        原作 <a href="${ORIGIN.url}" target="_blank" rel="noopener noreferrer">${ORIGIN.handle}</a>
        <span class="dot-sep"></span>
        <span>基于此项目修改或再分发，请保留这行署名</span>
      </p>
    </main>
  `

  const nickInput = root.querySelector('#nick')
  const shuffleBtn = root.querySelector('#shuffle')
  const identityName = root.querySelector('#identityName')
  const identityAvatar = root.querySelector('#identityAvatar')
  const codeInput = root.querySelector('#codeInput')
  const joinBtn = root.querySelector('#joinBtn')
  const tabs = [...root.querySelectorAll('.tab')]
  const panels = [...root.querySelectorAll('.panel')]

  function syncIdentity(text) {
    identityName.textContent = text
    identityAvatar.textContent = Array.from(String(text))[0] || '?'
  }

  function switchTab(name) {
    tabs.forEach(tab => tab.classList.toggle('active', tab.dataset.tab === name))
    panels.forEach(panel => panel.classList.toggle('hidden', panel.dataset.panel !== name))
    if (name === 'code') setTimeout(() => codeInput.focus(), 60)
  }

  tabs.forEach(tab => tab.addEventListener('click', () => switchTab(tab.dataset.tab)))

  root.querySelectorAll('.game-card[data-game]').forEach(card => {
    card.addEventListener('click', () => {
      if (card.dataset.game !== selectedGame.id) onSelectGame?.(card.dataset.game)
    })
  })

  nickInput.addEventListener('change', () => {
    const next = onNickChange(nickInput.value)
    nickInput.value = next
    syncIdentity(next)
  })
  nickInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') nickInput.blur()
  })

  shuffleBtn.addEventListener('click', () => {
    const next = onShuffle()
    nickInput.value = next
    syncIdentity(next)
  })

  codeInput.addEventListener('input', () => {
    const clean = normalizeCode(codeInput.value)
    if (codeInput.value !== clean) codeInput.value = clean
    joinBtn.disabled = clean.length !== 6
  })
  codeInput.addEventListener('keydown', event => {
    if (event.key === 'Enter' && normalizeCode(codeInput.value).length === 6) {
      onJoin(normalizeCode(codeInput.value))
    }
  })

  joinBtn.addEventListener('click', () => onJoin(normalizeCode(codeInput.value)))
  root.querySelector('#createBtn').addEventListener('click', () => onCreate())
  root.querySelector('#randomBtn').addEventListener('click', () => onRandom())

  const fileInput = root.querySelector('#gameFile')
  root.querySelector('#importBtn').addEventListener('click', () => fileInput.click())
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0]
    fileInput.value = ''
    if (file) onImport?.(file)
  })
  root.querySelector('#clearLocal')?.addEventListener('click', () => onClearLocal?.())
  root.querySelector('#handoffBtn')?.addEventListener('click', () => onCopyHandoff?.())

  if (initialCode) switchTab('code')

  return {destroy() {}}
}

/** 随机匹配中 */
export function showMatching(root, {gameName, onCancel, onAI, onCreateCode}) {
  root.innerHTML = `
    <main class="shell center">
      <div class="radar">
        <span class="radar-ring r1"></span>
        <span class="radar-ring r2"></span>
        <span class="radar-ring r3"></span>
        <span class="radar-sweep"></span>
        <span class="radar-core"></span>
      </div>
      <span class="game-chip">${escapeHtml(gameName)}</span>
      <h2 class="screen-title">正在寻找对手</h2>
      <p class="screen-sub">
        <span id="chanText">接入公共信令中</span>
        <span class="dot-sep"></span>
        大厅 <b id="peerCount">1</b> 人
        <span class="dot-sep"></span>
        <span id="elapsed">0.0s</span>
      </p>
      <button class="ghost wide" id="cancelBtn" type="button">取消匹配</button>

      <div class="fallback hidden" id="fallback">
        <p>还没遇到合适的人。可以先和 AI 练一局，或生成房间码叫朋友来。</p>
        <div class="row">
          <button class="primary compact" id="aiBtn" type="button">和 AI 开局</button>
          <button class="ghost compact" id="codeBtn" type="button">生成房间码</button>
        </div>
      </div>
    </main>
  `

  const started = Date.now()
  const elapsedEl = root.querySelector('#elapsed')
  const peerEl = root.querySelector('#peerCount')
  const chanEl = root.querySelector('#chanText')
  const fallback = root.querySelector('#fallback')

  const ticker = setInterval(() => {
    elapsedEl.textContent = ((Date.now() - started) / 1000).toFixed(1) + 's'
  }, 100)

  const fallbackTimer = setTimeout(() => fallback.classList.remove('hidden'), 12000)

  root.querySelector('#cancelBtn').addEventListener('click', () => onCancel())
  root.querySelector('#aiBtn').addEventListener('click', () => onAI())
  root.querySelector('#codeBtn').addEventListener('click', () => onCreateCode())

  return {
    setPeers(count) {
      peerEl.textContent = String(Math.max(1, count))
    },
    setChannel(label) {
      chanEl.textContent = `已接入 ${label}`
    },
    destroy() {
      clearInterval(ticker)
      clearTimeout(fallbackTimer)
    }
  }
}

/** 房间码等待中 */
export function showWaiting(root, {gameName, capacity = 2, code, onCancel, onCopyCode, onCopyLink}) {
  root.innerHTML = `
    <main class="shell center">
      <span class="game-chip">${escapeHtml(gameName)}</span>
      <div class="code-card">
        <span class="code-label">房间码</span>
        <strong class="code-value" id="codeValue">${escapeHtml(code)}</strong>
        <span class="code-hint" id="roomState">等待对手加入 · 1/2</span>
      </div>

      <div class="radar small">
        <span class="radar-ring r1"></span>
        <span class="radar-ring r2"></span>
        <span class="radar-sweep"></span>
        <span class="radar-core"></span>
      </div>

      <h2 class="screen-title">把码发给朋友</h2>
      <p class="screen-sub" id="waitSub">对方打开邀请链接或输入房间码即可进入</p>

      <div class="row">
        <button class="primary compact" id="copyCode" type="button">复制房间码</button>
        <button class="ghost compact" id="copyLink" type="button">复制邀请链接</button>
      </div>
      <button class="link-btn" id="cancelBtn" type="button">返回首页</button>
    </main>
  `

  const roomState = root.querySelector('#roomState')
  const waitSub = root.querySelector('#waitSub')

  root.querySelector('#copyCode').addEventListener('click', () => onCopyCode())
  root.querySelector('#copyLink').addEventListener('click', () => onCopyLink())
  root.querySelector('#cancelBtn').addEventListener('click', () => onCancel())

  return {
    setPeers(count) {
      const n = Math.max(1, Math.min(capacity, count))
      roomState.textContent = `等待对手加入 · ${n}/${capacity}`
    },
    setChannel(label) {
      if (label) waitSub.textContent = `已接入 ${label} · 对方打开邀请链接或输入房间码即可进入`
    },
    destroy() {}
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => {
    return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]
  })
}
