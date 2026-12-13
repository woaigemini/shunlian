/**
 * 联机对局外壳：玩家卡、RTT、回合计时、聊天、结算遮罩。
 * 由联机内核提供，所有游戏插件共用；游戏只需要往 stage 里塞自己的棋盘。
 */
export function createMatchShell(root, options) {
  const {
    gameName = '对局',
    nickname,
    opponentNick,
    mode = 'p2p',
    turnMs = 20000,
    onPhrase,
    onRematch,
    onLeave,
    onAI,
    onWait,
    onForfeit
  } = options

  root.innerHTML = `
    <main class="shell game">
      <header class="game-head">
        <div class="player me" id="meCard">
          <div class="avatar me-avatar" id="meAvatar">我</div>
          <div class="player-meta">
            <span class="player-name" id="meName">我</span>
            <span class="pips" id="mePips"><i></i><i></i></span>
          </div>
          <div class="bubbles" id="meBubbles"></div>
        </div>

        <div class="game-vs">
          <span class="rtt" id="rtt">${mode === 'ai' ? '本地 AI' : '直连中'}</span>
          <span class="round-tag" id="roundTag">准备中</span>
        </div>

        <div class="player opp" id="oppCard">
          <div class="bubbles" id="oppBubbles"></div>
          <div class="player-meta right">
            <span class="player-name" id="oppName">对手</span>
            <span class="pips" id="oppPips"><i></i><i></i></span>
          </div>
          <div class="avatar opp-avatar" id="oppAvatar">陌</div>
        </div>
      </header>

      <div class="turnbar">
        <div class="turn-row">
          <span id="turnText">等待开局</span>
          <span class="turn-clock" id="turnClock">—</span>
        </div>
        <div class="timer" id="timerBar"><i id="timerFill"></i></div>
      </div>

      <div class="game-stage" id="gameStage">
        <div class="round-flash" id="roundFlash"></div>
      </div>

      <div class="chatbar" id="chatbar">
        <button type="button" data-phrase="你好">你好</button>
        <button type="button" data-phrase="好棋">好棋</button>
        <button type="button" data-phrase="手下留情">手下留情</button>
        <button type="button" data-phrase="再来一局">再来一局</button>
      </div>

      <footer class="game-foot">
        <span class="mode-tag" id="modeTag">${gameName} · ${mode === 'ai' ? 'AI 练习' : 'P2P 直连'}</span>
        <span class="foot-note">${mode === 'ai' ? '没有陌生人时，也能先练一局' : '对局数据直接从浏览器发到浏览器'}</span>
        <button class="link-btn" id="leaveBtn" type="button">离开对局</button>
      </footer>

      <div class="overlay hidden" id="overlay">
        <div class="overlay-card" id="overlayCard"></div>
      </div>
    </main>
  `

  const stage = root.querySelector('#gameStage')
  const els = {
    meName: root.querySelector('#meName'),
    oppName: root.querySelector('#oppName'),
    meAvatar: root.querySelector('#meAvatar'),
    oppAvatar: root.querySelector('#oppAvatar'),
    mePips: root.querySelector('#mePips'),
    oppPips: root.querySelector('#oppPips'),
    meCard: root.querySelector('#meCard'),
    oppCard: root.querySelector('#oppCard'),
    rtt: root.querySelector('#rtt'),
    roundTag: root.querySelector('#roundTag'),
    turnText: root.querySelector('#turnText'),
    turnClock: root.querySelector('#turnClock'),
    timerBar: root.querySelector('#timerBar'),
    timerFill: root.querySelector('#timerFill'),
    flash: root.querySelector('#roundFlash'),
    bubblesMe: root.querySelector('#meBubbles'),
    bubblesOpp: root.querySelector('#oppBubbles'),
    overlay: root.querySelector('#overlay'),
    overlayCard: root.querySelector('#overlayCard')
  }

  els.meName.textContent = nickname
  els.oppName.textContent = opponentNick
  els.meAvatar.textContent = firstChar(nickname)
  els.oppAvatar.textContent = firstChar(opponentNick)

  let flashTimer = null
  let awayTimer = null
  let rttText = mode === 'ai' ? '本地 AI' : '直连中'

  root.querySelector('#leaveBtn').addEventListener('click', () => onLeave?.())
  root.querySelectorAll('#chatbar [data-phrase]').forEach(button => {
    button.addEventListener('click', () => onPhrase?.(button.dataset.phrase))
  })

  function setScores(myScore, oppScore) {
    setPips(els.mePips, myScore)
    setPips(els.oppPips, oppScore)
  }

  function setPips(target, score) {
    const safe = Math.max(0, Math.min(2, Number(score) || 0))
    target.innerHTML = Array.from({length: 2}, (_, i) => `<i class="${i < safe ? 'on' : ''}"></i>`).join('')
  }

  function setActive(who) {
    els.meCard.classList.toggle('active', who === 'me')
    els.oppCard.classList.toggle('active', who === 'opp')
  }

  function setTurnText(text) {
    els.turnText.textContent = text
  }

  function setRound(text) {
    els.roundTag.textContent = text
  }

  function setRemaining(remaining, total = turnMs) {
    const ratio = Math.max(0, Math.min(1, remaining / total))
    els.timerFill.style.width = `${ratio * 100}%`
    els.turnClock.textContent = remaining > 0 ? `${Math.ceil(remaining / 1000)}s` : '—'
    els.timerBar.classList.toggle('low', remaining > 0 && remaining <= 5000)
  }

  function setRTT(ms) {
    if (mode === 'ai') return
    rttText = typeof ms === 'number' && ms >= 0 ? `${Math.round(ms)} ms` : '直连中'
    els.rtt.textContent = rttText
  }

  function flash(text) {
    els.flash.textContent = text
    els.flash.classList.remove('show')
    void els.flash.offsetWidth
    els.flash.classList.add('show')
    clearTimeout(flashTimer)
    flashTimer = setTimeout(() => els.flash.classList.remove('show'), 1700)
  }

  function pushChat(text, self) {
    const holder = self ? els.bubblesMe : els.bubblesOpp
    const bubble = document.createElement('div')
    bubble.className = 'bubble'
    bubble.textContent = text
    holder.appendChild(bubble)
    setTimeout(() => bubble.remove(), 2800)
  }

  function clearAwayTimer() {
    if (awayTimer) {
      clearInterval(awayTimer)
      awayTimer = null
    }
  }

  function closeOverlay() {
    clearAwayTimer()
    els.overlay.classList.add('hidden')
    els.overlayCard.innerHTML = ''
  }

  function showOverlay(html) {
    clearAwayTimer()
    els.overlayCard.innerHTML = html
    els.overlay.classList.remove('hidden')
    els.overlayCard.querySelectorAll('[data-act]').forEach(button => {
      button.addEventListener('click', () => {
        const action = button.dataset.act
        if (action === 'rematch') {
          button.disabled = true
          button.textContent = '等待对方'
          onRematch?.()
        } else if (action === 'home') {
          onLeave?.()
        } else if (action === 'ai') {
          onAI?.()
        } else if (action === 'wait') {
          onWait?.()
        } else if (action === 'forfeit') {
          onForfeit?.()
        }
      })
    })
  }

  function opponentAway(deadline) {
    const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
    showOverlay(`
      <span class="overlay-badge">连接中断</span>
      <h2>等待对手重连</h2>
      <p class="overlay-sub">房间和对局都还在。<strong id="awayCount">${seconds}</strong> 秒内回来，本局继续；超时判对方负，AI 接管。</p>
      <div class="row">
        <button class="primary compact" data-act="forfeit" type="button">立即判负</button>
        <button class="ghost compact" data-act="home" type="button">返回首页</button>
      </div>
    `)
    const count = els.overlayCard.querySelector('#awayCount')
    awayTimer = setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      if (count) count.textContent = String(left)
      if (left <= 0) clearAwayTimer()
    }, 500)
  }

  function opponentLeft() {
    showOverlay(`
      <span class="overlay-badge">对手已离开</span>
      <h2>本局判你获胜</h2>
      <p class="overlay-sub">房间仍然保留。可以直接让 AI 接管继续，也可以留在房间里等一位新对手。</p>
      <div class="row">
        <button class="primary compact" data-act="ai" type="button">AI 接管继续</button>
        <button class="ghost compact" data-act="wait" type="button">等待新对手</button>
        <button class="ghost compact" data-act="home" type="button">返回首页</button>
      </div>
    `)
  }

  function waitForOpponent() {
    showOverlay(`
      <span class="overlay-badge">房间仍在</span>
      <h2>等待新对手</h2>
      <p class="overlay-sub">你还在原来的房间里。新对手加入后会自动开局，也可以先返回首页。</p>
      <div class="row">
        <button class="primary compact" data-act="ai" type="button">AI 接管</button>
        <button class="ghost compact" data-act="home" type="button">返回首页</button>
      </div>
    `)
  }

  return {
    stage,
    setScores,
    setActive,
    setTurnText,
    setRound,
    setRemaining,
    setRTT,
    flash,
    pushChat,
    showOverlay,
    closeOverlay,
    opponentLeft,
    opponentAway,
    waitForOpponent,
    destroy() {
      clearTimeout(flashTimer)
      clearAwayTimer()
    }
  }
}

function firstChar(text) {
  return Array.from(String(text || '?'))[0] || '?'
}
