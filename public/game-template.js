/**
 * 瞬连 · 本地游戏插件模板（可直接改）
 *
 * 原作：@woaigemini · https://github.com/woaigemini
 * 基于这份模板改出来的插件，请保留上面这行署名。
 *
 * 用法：
 *   1. 复制这个文件到本地，改个名字和玩法；
 *   2. 在瞬连首页点“导入本地游戏”，选中这个 .js 文件；
 *   3. 游戏会立即出现在列表里，可随机匹配或生成房间码。
 *
 * 联机规则：
 *   - 双方必须导入同一份文件（文件内容一致，房间才会一致）；
 *   - 你只负责游戏规则和棋盘，在线状态、配对、房间、聊天、RTT 都由联机内核提供。
 *
 * 使用边界：
 *   - 这个文件不依赖任何作者域名；需要联机 SDK 时请自行托管，不要引用作者的演示站。
 *
 * 插件契约：
 *   createMatch({role, isAI, send, onState, onTick, onEvent})
 *   createView(root, {role, createShell, onMove, onPhrase, ...})
 */
export default {
  id: 'reach-21',
  name: '抢 21',
  icon: '21',
  tagline: '轮流加 1–3，先到 21 者胜',
  badge: '2 人 · 回合制',
  capacity: 2,
  supportsAI: true,
  rules: '总数从 0 开始，双方轮流加 1、2 或 3，先加到 21 的人赢；不能超过 21。',

  createMatch({role, isAI = false, send, onState, onTick, onEvent}) {
    const TURN_MS = 15000
    let state = null
    let timer = null
    let aiTimer = null
    let dead = false

    const other = who => (who === 'host' ? 'guest' : 'host')

    function snapshot() {
      return state ? {status: state.status} : null
    }

    function publicState() {
      return {
        total: state.total,
        turn: state.turn,
        status: state.status,
        winner: state.winner,
        remaining: Math.max(0, state.deadline - Date.now()),
        seq: state.seq
      }
    }

    function publish(prev) {
      const pub = publicState()
      onState?.(pub)
      if (role === 'host' && !isAI) send?.({t: 'g:state', s: pub})
      if (prev && prev.status === 'playing' && pub.status === 'over') {
        onEvent?.({type: 'match-over', winner: pub.winner})
      }
    }

    function startGame() {
      const first = Math.random() < 0.5 ? 'host' : 'guest'
      state = {
        total: 0,
        turn: first,
        status: 'playing',
        winner: null,
        deadline: Date.now() + TURN_MS,
        seq: (state?.seq || 0) + 1
      }
      publish()
      maybeAI()
    }

    function pick(who, n) {
      if (!state || state.status !== 'playing' || state.turn !== who) return false
      if (!Number.isInteger(n) || n < 1 || n > 3) return false
      if (state.total + n > 21) return false

      const prev = snapshot()
      state.total += n
      state.seq += 1

      if (state.total === 21) {
        state.status = 'over'
        state.winner = who
        state.deadline = Date.now()
      } else {
        state.turn = other(who)
        state.deadline = Date.now() + TURN_MS
      }
      publish(prev)
      return true
    }

    function maybeAI() {
      if (!isAI || dead || !state || state.status !== 'playing' || state.turn !== 'guest') return
      clearTimeout(aiTimer)
      aiTimer = setTimeout(() => {
        if (dead || !state || state.status !== 'playing' || state.turn !== 'guest') return
        // 抢 21 的必胜位：1 / 5 / 9 / 13 / 17 / 21
        const targets = [21, 17, 13, 9, 5, 1]
        let n = Math.min(3, 21 - state.total)
        for (const target of targets) {
          const diff = target - state.total
          if (diff >= 1 && diff <= 3) {
            n = diff
            break
          }
        }
        pick('guest', n)
      }, 650)
    }

    function tick() {
      if (dead || !state) return
      const remain = state.status === 'playing' ? Math.max(0, state.deadline - Date.now()) : 0
      onTick?.(remain)
      if (role !== 'host' || state.status !== 'playing') return
      if (remain <= 0) {
        const prev = snapshot()
        state.status = 'over'
        state.winner = other(state.turn)
        publish(prev)
      }
    }

    function receive(msg) {
      if (dead || !msg) return
      if (msg.t === 'g:pick' && role === 'host') {
        pick('guest', msg.n)
        maybeAI()
        return
      }
      if (msg.t === 'g:state' && role === 'guest') {
        const prev = snapshot()
        state = {
          total: msg.s.total,
          turn: msg.s.turn,
          status: msg.s.status,
          winner: msg.s.winner,
          deadline: Date.now() + Math.max(0, msg.s.remaining || 0),
          seq: msg.s.seq || 0
        }
        const pub = publicState()
        onState?.(pub)
        if (prev && prev.status === 'playing' && pub.status === 'over') {
          onEvent?.({type: 'match-over', winner: pub.winner})
        }
        return
      }
      if (msg.t === 'g:rematch' && role === 'host') {
        startGame()
      }
    }

    function localMove(n) {
      if (dead) return
      if (role === 'host') {
        pick('host', n)
        return
      }
      if (!state || state.status !== 'playing' || state.turn !== 'guest') return
      if (state.total + n > 21) return
      send?.({t: 'g:pick', n})
    }

    function requestRematch() {
      if (dead) return
      if (role === 'host') {
        startGame()
        return
      }
      if (!state || state.status !== 'over') return
      send?.({t: 'g:rematch'})
      onEvent?.({type: 'rematch-wait'})
    }

    function start() {
      timer = setInterval(tick, 160)
      if (role === 'host') startGame()
    }

    function destroy() {
      dead = true
      clearInterval(timer)
      clearTimeout(aiTimer)
      timer = null
      aiTimer = null
    }

    return {start, receive, localMove, requestRematch, destroy, role, isAI}
  },

  createView(root, ctx) {
    const {role, createShell, onMove} = ctx
    const shell = createShell({turnMs: 15000})

    const board = document.createElement('div')
    board.className = 'reach21'
    const style = document.createElement('style')
    style.textContent = `
      .reach21 { display: flex; flex-direction: column; align-items: center; gap: 18px; padding: 6px 0 2px; }
      .reach21-total { font-family: ui-monospace, monospace; font-size: 72px; font-weight: 700; line-height: 1; color: #d8fff2; text-shadow: 0 0 40px rgba(94,241,192,.35); }
      .reach21-hint { font-size: 11px; color: #8d98b2; letter-spacing: .08em; }
      .reach21-actions { display: flex; gap: 10px; }
      .reach21-actions button { width: 84px; padding: 16px 0; border-radius: 16px; border: 1px solid rgba(255,255,255,.09); background: rgba(255,255,255,.04); color: #e9eefc; font-size: 18px; font-weight: 600; cursor: pointer; transition: .16s; font-family: inherit; }
      .reach21-actions button:hover:not(:disabled) { border-color: rgba(94,241,192,.45); background: rgba(94,241,192,.08); transform: translateY(-1px); }
      .reach21-actions button:disabled { opacity: .28; cursor: default; }
    `
    board.innerHTML = `
      <span class="reach21-hint">目标总数 21</span>
      <div class="reach21-total">0</div>
      <div class="reach21-actions">
        <button type="button" data-n="1">+1</button>
        <button type="button" data-n="2">+2</button>
        <button type="button" data-n="3">+3</button>
      </div>
    `
    board.appendChild(style)
    shell.stage.appendChild(board)

    const totalEl = board.querySelector('.reach21-total')
    const buttons = [...board.querySelectorAll('[data-n]')]

    buttons.forEach(button => {
      button.addEventListener('click', () => {
        if (button.disabled) return
        onMove?.(Number(button.dataset.n))
      })
    })

    shell.setRound('单局决胜')

    function setState(state) {
      totalEl.textContent = String(state.total)
      const mine = state.status === 'playing' && state.turn === role
      buttons.forEach(button => {
        const n = Number(button.dataset.n)
        button.disabled = !mine || state.total + n > 21
      })

      shell.setTurnText(
        state.status === 'playing' ? (mine ? '轮到你加数字' : '对方正在思考') : '本局结束'
      )
      shell.setActive(state.status === 'playing' ? (mine ? 'me' : 'opp') : null)
      shell.setScores(0, 0)
      if (state.status !== 'playing') shell.setRemaining(0)
      if (state.status === 'playing') shell.closeOverlay()
    }

    function onEvent(event) {
      if (!event) return
      if (event.type === 'match-over') {
        const title = event.winner === role ? '你赢了' : '惜败'
        shell.showOverlay(`
          <span class="overlay-badge">对局结束</span>
          <h2>${title}</h2>
          <p class="overlay-sub">总数停在 21，${event.winner === role ? '你' : '对手'}抢先到达。</p>
          <div class="row">
            <button class="primary compact" data-act="rematch" type="button">再来一局</button>
            <button class="ghost compact" data-act="home" type="button">返回首页</button>
          </div>
        `)
      } else if (event.type === 'rematch-wait') {
        shell.showOverlay(`
          <span class="overlay-badge">再来一局</span>
          <h2>已发出邀请</h2>
          <p class="overlay-sub">等待对方回应</p>
          <div class="row">
            <button class="ghost compact" data-act="home" type="button">返回首页</button>
          </div>
        `)
      }
    }

    return {
      setState,
      setRemaining: ms => shell.setRemaining(ms, 15000),
      setRTT: shell.setRTT,
      onEvent,
      pushChat: shell.pushChat,
      opponentLeft: shell.opponentLeft,
      opponentAway: shell.opponentAway,
      waitForOpponent: shell.waitForOpponent,
      destroy: shell.destroy
    }
  }
}
