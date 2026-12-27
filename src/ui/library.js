import {ORIGIN} from '../core/origin.js'

/**
 * 瞬连 · 游戏启动平台 UI
 *
 * 设计语言沿用《坦克对战》的「精密沙盘 / SECURE TERMINAL」：
 * 深海军蓝底、工程网格、45° 切角、陶瓷装甲蓝 + 荧光青。
 * 平台本身不承载任何游戏逻辑：点击卡片 = 启动对应子应用。
 */

const escapeHtml = value =>
  String(value ?? '').replace(/[&<>"']/g, ch => {
    return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]
  })

/* ───────────────────────── 美术：坦克主视觉 ───────────────────────── */

let artSeq = 0

/**
 * 生成《坦克对战》主题插画（纯 SVG，无外部资源）。
 * variant: hero 主视觉 / card 卡片封面 / detail 详情头图
 */
function tankArt(variant = 'card') {
  const uid = `ta${++artSeq}`
  return `
  <svg class="tank-art tank-art--${variant}" viewBox="0 0 960 620" preserveAspectRatio="xMidYMid slice" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <radialGradient id="${uid}bg" cx="0.62" cy="0.36" r="0.85">
        <stop offset="0" stop-color="#12233a"/>
        <stop offset="0.55" stop-color="#0a1526"/>
        <stop offset="1" stop-color="#050a13"/>
      </radialGradient>
      <linearGradient id="${uid}hull" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#eef7ff"/>
        <stop offset="0.42" stop-color="#c9dcee"/>
        <stop offset="0.56" stop-color="#9db5cc"/>
        <stop offset="1" stop-color="#d9e8f6"/>
      </linearGradient>
      <linearGradient id="${uid}deck" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#233b57"/>
        <stop offset="1" stop-color="#0c1727"/>
      </linearGradient>
      <linearGradient id="${uid}track" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#4a6079"/>
        <stop offset="0.5" stop-color="#25374c"/>
        <stop offset="1" stop-color="#101b2b"/>
      </linearGradient>
      <linearGradient id="${uid}gun" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#c6d9e9"/>
        <stop offset="0.5" stop-color="#68809a"/>
        <stop offset="1" stop-color="#22344a"/>
      </linearGradient>
      <radialGradient id="${uid}core">
        <stop offset="0" stop-color="#f0fbff"/>
        <stop offset="0.35" stop-color="#7dd3fc"/>
        <stop offset="0.75" stop-color="#0ea5e9"/>
        <stop offset="1" stop-color="#0369a1" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="${uid}sweep">
        <stop offset="0" stop-color="#38bdf8" stop-opacity="0.32"/>
        <stop offset="1" stop-color="#38bdf8" stop-opacity="0"/>
      </radialGradient>
      <pattern id="${uid}grid" width="48" height="48" patternUnits="userSpaceOnUse">
        <path d="M48 0H0V48" stroke="#6a8bb0" stroke-opacity="0.1" stroke-width="1"/>
      </pattern>
      <filter id="${uid}glow" x="-80%" y="-80%" width="260%" height="260%">
        <feGaussianBlur stdDeviation="7" result="blur"/>
        <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
    </defs>

    <rect width="960" height="620" fill="url(#${uid}bg)"/>
    <rect width="960" height="620" fill="url(#${uid}grid)"/>

    <g stroke="#38bdf8" stroke-opacity="0.16" fill="none" stroke-width="1.2">
      <path d="M-60 520C96 470 132 556 268 528S506 438 632 486s222 34 388-46"/>
      <path d="M-40 574C128 528 188 604 336 566S560 490 704 536s188 12 316-58"/>
      <path d="M-80 452C92 408 178 474 304 444S520 362 660 408s236 12 380-58"/>
      <path d="M-20 396C150 350 208 414 356 386S578 304 720 350s172 6 320-52"/>
    </g>

    <g class="tank-art-radar" transform="translate(480 310)">
      <circle r="252" stroke="#38bdf8" stroke-opacity="0.12"/>
      <circle r="188" stroke="#38bdf8" stroke-opacity="0.16" stroke-dasharray="3 10"/>
      <circle r="118" stroke="#38bdf8" stroke-opacity="0.18"/>
      <path d="M-276 0H276M0 -276V276" stroke="#38bdf8" stroke-opacity="0.09"/>
      <circle cx="0" cy="0" r="3.4" fill="#38bdf8" filter="url(#${uid}glow)"/>
      <g>
        <path d="M0 0 L0 -252 A252 252 0 0 1 178 -178 Z" fill="url(#${uid}sweep)">
          <animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="11s" repeatCount="indefinite"/>
        </path>
      </g>
      <circle cx="206" cy="-116" r="3" fill="#34d399"/>
      <circle cx="-166" cy="148" r="2.4" fill="#fb7185"/>
    </g>

    <g class="tank-real" transform="translate(480 320) scale(1.95) translate(-480 -320)">
      <ellipse cx="480" cy="342" rx="205" ry="58" fill="#02050a" opacity="0.62"/>
      <image href="games/tank-arena/assets/chassis/medium-tank.webp" x="352" y="192" width="256" height="256"/>
      <image href="games/tank-arena/assets/chassis/medium-tank-platform.webp" x="352" y="192" width="256" height="256"/>
      <image href="games/tank-arena/assets/weapons/heavy-cannon.webp" x="368" y="192" width="256" height="256" transform="rotate(-14 480 320)"/>
      <image href="games/tank-arena/assets/detectors/detector-radar.webp" x="456" y="272" width="128" height="128"/>
    </g>

    <g class="tank-unit" transform="translate(470 322)">
      <ellipse cx="0" cy="140" rx="300" ry="46" fill="#02050a" opacity="0.6"/>

      <g>
        <rect x="-262" y="-142" width="486" height="60" rx="30" fill="url(#${uid}track)" stroke="#617c9b" stroke-width="2"/>
        <rect x="-262" y="82" width="486" height="60" rx="30" fill="url(#${uid}track)" stroke="#617c9b" stroke-width="2"/>
        <g stroke="#a9c1d8" stroke-opacity="0.42" stroke-width="2">
          <path d="M-228 -112v10M-172 -112v10M-116 -112v10M-60 -112v10M-4 -112v10M52 -112v10M108 -112v10M164 -112v10"/>
          <path d="M-228 112v10M-172 112v10M-116 112v10M-60 112v10M-4 112v10M52 112v10M108 112v10M164 112v10"/>
        </g>
      </g>

      <path d="M-240 -78H122L182 -48L208 0L182 48L122 78H-240Q-270 78 -270 48V-48Q-270 -78 -240 -78Z"
            fill="url(#${uid}hull)" stroke="#e4f0fb" stroke-width="2.4"/>
      <path d="M-232 -68H114L166 -44" stroke="#ffffff" stroke-opacity="0.62" stroke-width="2"/>
      <path d="M-232 68H114L166 44" stroke="#617a93" stroke-opacity="0.55" stroke-width="2"/>

      <path d="M-208 -50H-52V50H-208Z" fill="url(#${uid}deck)" stroke="#8ba3bb" stroke-width="1.6"/>
      <circle cx="-152" cy="0" r="44" fill="#081321" stroke="#9cb3c9" stroke-width="2"/>
      <circle cx="-152" cy="0" r="30" fill="url(#${uid}core)" filter="url(#${uid}glow)"/>
      <circle cx="-152" cy="0" r="11" fill="#e8faff"/>

      <g fill="#5d7691">
        <circle cx="-238" cy="-52" r="3"/><circle cx="-238" cy="52" r="3"/>
        <circle cx="-32" cy="-52" r="3"/><circle cx="-32" cy="52" r="3"/>
        <circle cx="88" cy="-36" r="3"/><circle cx="88" cy="36" r="3"/>
      </g>

      <circle cx="58" cy="0" r="108" fill="url(#${uid}deck)" stroke="#d3e3f2" stroke-width="2.4"/>
      <circle cx="58" cy="0" r="86" fill="none" stroke="#38bdf8" stroke-opacity="0.46" stroke-dasharray="4 8"/>
      <circle cx="58" cy="0" r="60" fill="#0a1626" stroke="#a9c1d8" stroke-width="2"/>
      <circle cx="58" cy="0" r="34" fill="none" stroke="#38bdf8" stroke-opacity="0.3"/>

      <path d="M104 -36H214V36H104Z" fill="url(#${uid}hull)" stroke="#dceaf7" stroke-width="2"/>
      <rect x="204" y="-16" width="196" height="32" rx="9" fill="url(#${uid}gun)" stroke="#d5e5f4" stroke-width="2"/>
      <rect x="382" y="-26" width="36" height="52" rx="9" fill="#1b2e46" stroke="#d5e5f4" stroke-width="2"/>
      <rect x="394" y="-19" width="11" height="38" rx="5" fill="#38bdf8" opacity="0.85"/>

      <rect x="-16" y="-124" width="38" height="28" rx="7" fill="#12233a" stroke="#8fb3d4" stroke-width="1.6"/>
      <circle cx="3" cy="-110" r="6.5" fill="#34d399" filter="url(#${uid}glow)"/>
      <circle cx="28" cy="-50" r="21" fill="#16283e" stroke="#9db4ca" stroke-width="2"/>
      <circle cx="28" cy="-50" r="9" fill="#0a1626"/>

      <path d="M-238 -18H-214M-238 18H-214" stroke="#38bdf8" stroke-opacity="0.5" stroke-width="2"/>
    </g>

    <g fill="#6684a3" font-family="'Cascadia Code', 'JetBrains Mono', Consolas, monospace" font-size="11" letter-spacing="2.4">
      <text x="54" y="68">SECURE TERMINAL / DECK-01</text>
      <text x="54" y="566">UNIT-07 · MEDIUM TANK · LIVE</text>
      <text x="756" y="566">TANK ARENA · 1.0</text>
    </g>
    <g stroke="#38bdf8" stroke-opacity="0.4">
      <path d="M36 96V36H96M864 36H924V96M36 524V584H96M924 524V584H864"/>
    </g>
  </svg>`
}

/** 未知游戏的通用封面（未来接入新游戏时的兜底美术） */
function genericArt(game, variant = 'card') {
  const mark = escapeHtml(game.mark || game.name?.slice(0, 1) || '游')
  return `
  <svg class="tank-art tank-art--${variant}" viewBox="0 0 960 620" preserveAspectRatio="xMidYMid slice" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <radialGradient id="g-${escapeHtml(game.id)}" cx="0.5" cy="0.4" r="0.8">
        <stop offset="0" stop-color="#12233a"/><stop offset="1" stop-color="#050a13"/>
      </radialGradient>
      <pattern id="gp-${escapeHtml(game.id)}" width="48" height="48" patternUnits="userSpaceOnUse">
        <path d="M48 0H0V48" stroke="#6a8bb0" stroke-opacity="0.1"/>
      </pattern>
    </defs>
    <rect width="960" height="620" fill="url(#g-${escapeHtml(game.id)})"/>
    <rect width="960" height="620" fill="url(#gp-${escapeHtml(game.id)})"/>
    <circle cx="480" cy="300" r="190" stroke="#38bdf8" stroke-opacity="0.16"/>
    <circle cx="480" cy="300" r="120" stroke="#38bdf8" stroke-opacity="0.2" stroke-dasharray="4 10"/>
    <text x="480" y="336" text-anchor="middle" fill="#dbeafe" font-family="'Bahnschrift', 'Microsoft YaHei', sans-serif" font-size="112" font-weight="700" opacity="0.92">${mark}</text>
  </svg>`
}

function renderArt(game, variant) {
  return game.art === 'tank' ? tankArt(variant) : genericArt(game, variant)
}

/* ───────────────────────── 页面：游戏库 ───────────────────────── */

export function showLibrary(root, options) {
  const {games = [], featuredId = '', openGameId = '', onLaunch, onOnline} = options || {}
  const featured = games.find(game => game.id === featuredId) || games[0]
  if (!featured) throw new Error('游戏目录为空')

  document.body.classList.add('deck-mode')

  const cards = games
    .map((game, index) => {
      const tags = (game.tags || []).slice(0, 3).map(tag => `<span>${escapeHtml(tag)}</span>`).join('')
      return `
      <article class="game-tile" data-game-id="${escapeHtml(game.id)}" tabindex="0" role="button" aria-label="启动 ${escapeHtml(game.name)}">
        <div class="tile-art">${renderArt(game, 'card')}</div>
        <div class="tile-veil"></div>
        <div class="tile-chrome">
          <span class="tile-index">0${index + 1}</span>
          <span class="tile-version">v${escapeHtml(game.version)}</span>
        </div>
        <button class="tile-detail-btn" data-detail-id="${escapeHtml(game.id)}" type="button">详情</button>
        <div class="tile-info">
          <div class="tile-heading">
            <h3>${escapeHtml(game.name)}</h3>
            <span>${escapeHtml(game.en)}</span>
          </div>
          <p>${escapeHtml(game.summary)}</p>
          <div class="tile-tags">${tags}</div>
        </div>
        <div class="tile-launch">
          <button class="tile-action online" type="button" data-online-id="${escapeHtml(game.id)}">联机对战</button>
          <button class="tile-action" type="button" data-launch-id="${escapeHtml(game.id)}">单人模式</button>
        </div>
      </article>`
    })
    .join('')

  root.innerHTML = `
    <div class="deck">
      <div class="deck-gridlines" aria-hidden="true"></div>
      <div class="deck-glow g1" aria-hidden="true"></div>
      <div class="deck-glow g2" aria-hidden="true"></div>

      <header class="deck-top">
        <a class="deck-brand" href="#/" aria-label="瞬连游戏平台">
          <span class="deck-mark" aria-hidden="true">
            <span>瞬</span>
          </span>
          <span class="deck-brand-text">
            <strong>瞬连</strong>
            <span>GAME DECK / 游戏平台</span>
          </span>
        </a>
        <div class="deck-top-mid">
          <span class="deck-sys"><i></i>SYSTEM ONLINE</span>
          <span class="deck-sep"></span>
          <span class="deck-online-note">浏览器即开 · 无需安装</span>
        </div>
        <div class="deck-top-right">
          <span class="deck-clock" id="deckClock">--:--:--</span>
          <span class="deck-build">BUILD 1.0.0</span>
        </div>
      </header>

      <main class="deck-main">
        <section class="deck-hero" aria-label="精选游戏">
          <div class="hero-copy">
            <p class="hero-kicker"><span class="hero-pip"></span>FEATURED GAME<b>${escapeHtml(featured.en)}</b></p>
            <h1 class="hero-title">${escapeHtml(featured.name)}</h1>
            <p class="hero-en">${escapeHtml(featured.en)}</p>
            <p class="hero-desc">${escapeHtml(featured.description)}</p>
            <div class="hero-tags">
              ${(featured.tags || []).map(tag => `<span>${escapeHtml(tag)}</span>`).join('')}
            </div>
            <div class="hero-actions">
              <button class="deck-btn primary" type="button" data-online-id="${escapeHtml(featured.id)}">
                <span class="btn-bracket" aria-hidden="true"></span>
                联机对战
                <b aria-hidden="true">↗</b>
              </button>
              <button class="deck-btn ghost" type="button" data-launch-id="${escapeHtml(featured.id)}">单人模式</button>
              <button class="deck-btn ghost" type="button" data-detail-id="${escapeHtml(featured.id)}">游戏详情</button>
            </div>
            <div class="hero-meta">
              <span><i>VER</i>v${escapeHtml(featured.version)}</span>
              <span><i>UPD</i>${escapeHtml(featured.updatedLabel)}</span>
              <span><i>MODE</i>${escapeHtml((featured.tags || [])[0] || '')}</span>
            </div>
          </div>
          <div class="hero-visual">
            ${renderArt(featured, 'hero')}
            <div class="hero-scanline" aria-hidden="true"></div>
            <div class="hero-hud hud-tl"><span>UNIT / 07</span><i></i></div>
            <div class="hero-hud hud-br"><span>SECTOR · DUNE</span><i></i></div>
            <div class="hero-tick tick-a" aria-hidden="true"></div>
            <div class="hero-tick tick-b" aria-hidden="true"></div>
          </div>
        </section>

        <section class="deck-library" aria-label="游戏库">
          <header class="deck-section-head">
            <div class="section-title">
              <span class="section-no">02</span>
              <h2>游戏库</h2>
              <em>${String(games.length).padStart(2, '0')}</em>
            </div>
            <div class="section-line" aria-hidden="true"></div>
            <span class="section-note">SELECT A GAME / 选择游戏</span>
          </header>

          <div class="deck-game-grid">
            ${cards}
            <div class="tile-ghost" aria-hidden="true">
              <span class="ghost-index">SLOT 02</span>
              <span class="ghost-plus">+</span>
              <strong>更多游戏接入中</strong>
              <p>下一个战场正在装配</p>
            </div>
          </div>
        </section>

        <section class="deck-brief" aria-label="平台说明">
          <div class="brief-card">
            <span class="brief-no">A</span>
            <div><strong>独立运行</strong><p>每款游戏都是独立子应用，进入后由游戏自己的引擎驱动。</p></div>
          </div>
          <div class="brief-card">
            <span class="brief-no">B</span>
            <div><strong>版本可追踪</strong><p>平台记录每款游戏的版本与更新日志，保持最新可玩。</p></div>
          </div>
          <div class="brief-card">
            <span class="brief-no">C</span>
            <div><strong>持续扩充</strong><p>新的游戏与版本会以卡片形式加入这个游戏库。</p></div>
          </div>
        </section>

        <footer class="deck-footer">
          <span>瞬连 · GAME DECK <b>v1.0</b></span>
          <span class="foot-sep"></span>
          <span>浏览器即开 · 无需安装</span>
          <span class="foot-sep"></span>
          <span>原作 <a href="${ORIGIN.url}" target="_blank" rel="noopener noreferrer">${ORIGIN.handle}</a> · MIT License</span>
        </footer>
      </main>

      <div class="deck-detail-layer" id="deckDetailLayer" aria-hidden="true"></div>
    </div>
  `

  const clockEl = root.querySelector('#deckClock')
  const clockTimer = setInterval(() => {
    if (!clockEl) return
    const now = new Date()
    clockEl.textContent = [now.getHours(), now.getMinutes(), now.getSeconds()]
      .map(value => String(value).padStart(2, '0'))
      .join(':')
  }, 1000)
  if (clockEl) clockEl.textContent = '--:--:--'

  const detailLayer = root.querySelector('#deckDetailLayer')
  let activeGameId = ''

  function closeDetail() {
    activeGameId = ''
    detailLayer.classList.remove('is-open')
    detailLayer.setAttribute('aria-hidden', 'true')
    detailLayer.innerHTML = ''
    document.documentElement.classList.remove('deck-lock')
  }

  function openDetail(gameId) {
    const game = games.find(item => item.id === gameId)
    if (!game) return
    activeGameId = game.id
    const featureRows = (game.features || [])
      .map(([title, text]) => `<li><b>${escapeHtml(title)}</b><span>${escapeHtml(text)}</span></li>`)
      .join('')
    const changelog = (game.changelog || [])
      .map(
        entry => `
        <article class="log-entry">
          <div class="log-head">
            <span class="log-ver">v${escapeHtml(entry.version)}</span>
            <span class="log-date">${escapeHtml(entry.date)}</span>
            <strong>${escapeHtml(entry.title || '版本更新')}</strong>
          </div>
          <ul>${(entry.notes || []).map(note => `<li>${escapeHtml(note)}</li>`).join('')}</ul>
        </article>`
      )
      .join('')
    const controls = (game.controls || []).map(key => `<span>${escapeHtml(key)}</span>`).join('')
    const modes = game.modes
      ? game.modes.split('/').map(item => `<span>${escapeHtml(item.trim())}</span>`).join('')
      : ''

    detailLayer.innerHTML = `
      <div class="detail-backdrop" data-close-detail></div>
      <aside class="game-detail" role="dialog" aria-modal="true" aria-label="${escapeHtml(game.name)} 详情">
        <div class="detail-art">
          ${renderArt(game, 'detail')}
          <div class="detail-art-veil"></div>
          <button class="detail-close" type="button" data-close-detail aria-label="关闭详情">×</button>
          <div class="detail-art-label">GAME DOSSIER / ${escapeHtml(game.en)}</div>
        </div>
        <div class="detail-body">
          <div class="detail-title-row">
            <h2>${escapeHtml(game.name)}</h2>
            <span class="detail-version">v${escapeHtml(game.version)}</span>
          </div>
          <p class="detail-desc">${escapeHtml(game.description)}</p>

          <div class="detail-specs">
            <div><span>类型</span><b>独立游戏 · 子应用</b></div>
            <div><span>模式</span><b class="spec-modes">${modes || '待补充'}</b></div>
            <div><span>最近更新</span><b>${escapeHtml(game.updatedLabel || game.updated || '—')}</b></div>
          </div>

          <h3 class="detail-h3">玩法特性</h3>
          <ul class="detail-features">${featureRows}</ul>

          ${
            controls
              ? `<h3 class="detail-h3">操作</h3><div class="detail-controls">${controls}</div>`
              : ''
          }

          <h3 class="detail-h3">版本记录</h3>
          <div class="detail-changelog">${changelog}</div>

          <div class="detail-cta">
            <button class="deck-btn primary" type="button" data-online-id="${escapeHtml(game.id)}">
              联机对战 <b aria-hidden="true">↗</b>
            </button>
            <button class="deck-btn ghost" type="button" data-launch-id="${escapeHtml(game.id)}">单人模式</button>
            <span class="detail-entry">${escapeHtml(game.entry)}</span>
          </div>
        </div>
      </aside>`

    detailLayer.classList.add('is-open')
    detailLayer.setAttribute('aria-hidden', 'false')
    document.documentElement.classList.add('deck-lock')

    detailLayer.querySelectorAll('[data-close-detail]').forEach(el => {
      el.addEventListener('click', closeDetail)
    })
    detailLayer.querySelector('[data-launch-id]')?.addEventListener('click', () => {
      closeDetail()
      onLaunch?.(game)
    })
    detailLayer.querySelector('[data-online-id]')?.addEventListener('click', () => {
      closeDetail()
      if (onOnline) onOnline(game)
      else onLaunch?.(game)
    })
  }

  root.querySelectorAll('.game-tile').forEach(article => {
    article.addEventListener('click', event => {
      if (event.target.closest('[data-detail-id], [data-launch-id], [data-online-id]')) return
      const game = games.find(item => item.id === article.dataset.gameId)
      if (game) onLaunch?.(game)
    })
    article.addEventListener('keydown', event => {
      if (event.target.closest('[data-detail-id], [data-launch-id], [data-online-id]')) return
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        const game = games.find(item => item.id === article.dataset.gameId)
        if (game) onLaunch?.(game)
      }
    })
  })

  root.querySelectorAll('[data-launch-id]').forEach(button => {
    button.addEventListener('click', () => {
      if (button.closest('.game-detail')) return
      const game = games.find(item => item.id === button.dataset.launchId)
      if (game) onLaunch?.(game)
    })
  })

  root.querySelectorAll('[data-online-id]').forEach(button => {
    button.addEventListener('click', event => {
      event.stopPropagation()
      if (button.closest('.game-detail')) return
      const game = games.find(item => item.id === button.dataset.onlineId)
      if (!game) return
      if (onOnline) onOnline(game)
      else onLaunch?.(game)
    })
  })

  root.querySelectorAll('[data-detail-id]').forEach(button => {
    button.addEventListener('click', event => {
      event.stopPropagation()
      openDetail(button.dataset.detailId)
    })
  })

  const onKeydown = event => {
    if (event.key === 'Escape' && activeGameId) closeDetail()
  }
  document.addEventListener('keydown', onKeydown)

  if (openGameId) openDetail(openGameId)

  return {
    openGame: openDetail,
    destroy() {
      clearInterval(clockTimer)
      document.removeEventListener('keydown', onKeydown)
      document.body.classList.remove('deck-mode')
      document.documentElement.classList.remove('deck-lock')
    },
  }
}

/* ───────────────────────── 启动过场 ───────────────────────── */

export function showLaunchSequence(root, game, onDone) {
  const existing = root.querySelector('.launch-veil')
  if (existing) return
  const veil = document.createElement('div')
  veil.className = 'launch-veil'
  veil.innerHTML = `
    <div class="launch-frame">
      <span class="launch-corner c1" aria-hidden="true"></span>
      <span class="launch-corner c2" aria-hidden="true"></span>
      <span class="launch-corner c3" aria-hidden="true"></span>
      <span class="launch-corner c4" aria-hidden="true"></span>
      <p class="launch-kicker">LAUNCH SEQUENCE / ${escapeHtml(game.en)}</p>
      <div class="launch-emblem" aria-hidden="true">
        <span class="launch-ring"></span>
        <span class="launch-core"></span>
      </div>
      <h2 class="launch-title">正在进入《${escapeHtml(game.name)}》</h2>
      <div class="launch-bar"><i></i></div>
      <p class="launch-sub">正在唤醒游戏引擎 · 请稍候</p>
    </div>`
  root.appendChild(veil)
  document.documentElement.classList.add('deck-lock')
  requestAnimationFrame(() => veil.classList.add('is-on'))
  const timer = setTimeout(() => {
    document.documentElement.classList.remove('deck-lock')
    onDone?.()
  }, 1150)
  return () => {
    clearTimeout(timer)
    veil.remove()
    document.documentElement.classList.remove('deck-lock')
  }
}