import {TURN_MS} from './match.js'

const MARK_SVG = {
  X: '<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M31 31 L69 69 M69 31 L31 69"/></svg>',
  O: '<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="23"/></svg>'
}

export function createView(root, options) {
  const {role, onMove, onPhrase, onRematch, onLeave, onAI, createShell} = options

  // 玩家卡、RTT、聊天、结算遮罩由联机内核注入，游戏插件只拿到 stage
  const shell = createShell({turnMs: TURN_MS})

  // 游戏插件只负责往 stage 里放自己的棋盘
  const wrap = document.createElement('div')
  wrap.className = 'board-wrap'
  const boardEl = document.createElement('div')
  boardEl.className = 'board'
  wrap.appendChild(boardEl)
  shell.stage.appendChild(wrap)

  const cells = Array.from({length: 9}, (_, index) => {
    const cell = document.createElement('button')
    cell.type = 'button'
    cell.className = 'cell'
    cell.dataset.mark = ''
    cell.setAttribute('aria-label', `第 ${index + 1} 格`)
    cell.addEventListener('click', () => {
      if (!cell.classList.contains('playable')) return
      onMove?.(index)
    })
    boardEl.appendChild(cell)
    return cell
  })

  function renderState(state) {
    if (!state) return

    state.board.forEach((mark, index) => {
      const cell = cells[index]
      if (cell.dataset.mark !== (mark || '')) {
        cell.dataset.mark = mark || ''
        cell.innerHTML = mark ? MARK_SVG[mark] : ''
      }
      cell.classList.toggle('x', mark === 'X')
      cell.classList.toggle('o', mark === 'O')
      cell.classList.toggle('win', Boolean(state.line && state.line.includes(index)))
      const playable = state.status === 'playing' && state.turn === role && !mark
      cell.classList.toggle('playable', playable)
      cell.disabled = !playable
    })

    const scores = state.scores || {host: 0, guest: 0}
    shell.setScores(scores[role] || 0, scores[role === 'host' ? 'guest' : 'host'] || 0)
    shell.setRound(`第 ${state.round} 局`)
    shell.setActive(state.status === 'playing' ? (state.turn === role ? 'me' : 'opp') : null)

    if (state.status === 'playing') {
      shell.setTurnText(state.turn === role ? '轮到你落子' : '对方正在思考')
    } else if (state.status === 'round-ended') {
      shell.setTurnText('本局结束，即将进入下一局')
    } else {
      shell.setTurnText('对局结束')
    }

    if (state.status !== 'playing') shell.setRemaining(0)
  }

  function showResult(event) {
    const scores = event.scores || {host: 0, guest: 0}
    const myScore = scores[role] || 0
    const oppScore = scores[role === 'host' ? 'guest' : 'host'] || 0
    const winner = event.winner
    let title = '平局'
    if (winner === role) title = '你赢了'
    else if (winner !== 'draw') title = '惜败'

    shell.showOverlay(`
      <span class="overlay-badge">对局结束</span>
      <h2>${title}</h2>
      <p class="overlay-score">${myScore} <span>:</span> ${oppScore}</p>
      <div class="row">
        <button class="primary compact" data-act="rematch" type="button">再来一局</button>
        <button class="ghost compact" data-act="home" type="button">返回首页</button>
      </div>
    `)
  }

  function onEvent(event) {
    if (!event) return
    switch (event.type) {
      case 'round-start':
        shell.closeOverlay()
        shell.flash(`第 ${event.round} 局`)
        break
      case 'round-end': {
        const text =
          event.winner === 'draw'
            ? '平局'
            : event.winner === role
              ? '你赢下这一局'
              : '对手赢下这一局'
        shell.flash(text)
        break
      }
      case 'match-over':
        showResult(event)
        break
      case 'rematch-wait':
        shell.showOverlay(`
          <span class="overlay-badge">再来一局</span>
          <h2>已发出邀请</h2>
          <p class="overlay-sub">等待对方回应，对方也可以主动点再来一局</p>
          <div class="row">
            <button class="ghost compact" data-act="home" type="button">返回首页</button>
          </div>
        `)
        break
      default:
        break
    }
  }

  return {
    setState: renderState,
    setRemaining: ms => shell.setRemaining(ms, TURN_MS),
    setRTT: shell.setRTT,
    onEvent,
    pushChat: shell.pushChat,
    opponentLeft: shell.opponentLeft,
    opponentAway: shell.opponentAway,
    waitForOpponent: shell.waitForOpponent,
    destroy: shell.destroy
  }
}
