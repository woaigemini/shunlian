import {aiMove, emptyBoard, resultOf} from './rules.js'

export const TURN_MS = 20000
const ROUND_BREAK_MS = 2600

/**
 * 一局三局两胜的井字棋。
 * host 侧持有权威状态，guest 只发送落子意图并渲染 host 广播的状态。
 * isAI = true 时，host 本地驱动一个 AI 对手。
 */
export function createMatch({role, isAI = false, send, onState, onTick, onEvent}) {
  let state = null
  let timer = null
  let aiTimer = null
  let dead = false
  let pendingMove = false
  let seq = 0

  const markFor = who => (who === 'host' ? 'X' : 'O')
  const other = who => (who === 'host' ? 'guest' : 'host')

  function snapshot() {
    return state ? {status: state.status, round: state.round} : null
  }

  function publicState() {
    return {
      round: state.round,
      scores: {...state.scores},
      board: [...state.board],
      turn: state.turn,
      status: state.status,
      roundWinner: state.roundWinner,
      matchWinner: state.matchWinner,
      line: state.line,
      remaining: Math.max(0, state.deadline - Date.now()),
      firstOfMatch: state.firstOfMatch,
      seq: ++seq
    }
  }

  function emitTransitions(prev, pub) {
    if (!prev) return
    if (pub.status === 'playing' && prev.status !== 'playing') {
      onEvent?.({type: 'round-start', round: pub.round})
    }
    if (pub.status !== 'playing' && prev.status === 'playing') {
      onEvent?.({type: 'round-end', winner: pub.roundWinner, round: pub.round})
    }
    if (pub.status === 'match-over' && prev.status !== 'match-over') {
      onEvent?.({type: 'match-over', winner: pub.matchWinner, scores: pub.scores})
    }
  }

  function publish(prev) {
    if (!state) return
    const pub = publicState()
    onState?.(pub)
    emitTransitions(prev, pub)
    if (role === 'host' && !isAI) send?.({t: 'g:state', s: pub})
  }

  function finishRound(prev) {
    const {scores, round} = state
    if (scores.host >= 2 || scores.guest >= 2 || round >= 3) {
      state.status = 'match-over'
      state.matchWinner =
        scores.host === scores.guest ? 'draw' : scores.host > scores.guest ? 'host' : 'guest'
    } else {
      state.status = 'round-ended'
      state.nextAt = Date.now() + ROUND_BREAK_MS
    }
    publish(prev)
  }

  function handleTimeout() {
    const prev = snapshot()
    const loser = state.turn
    state.roundWinner = other(loser)
    state.line = null
    state.scores[state.roundWinner] += 1
    finishRound(prev)
  }

  function applyMove(who, cell) {
    if (!state || state.status !== 'playing' || state.turn !== who) return false
    if (!Number.isInteger(cell) || cell < 0 || cell > 8 || state.board[cell]) return false

    const prev = snapshot()
    state.board[cell] = markFor(who)
    const result = resultOf(state.board)

    if (result) {
      state.roundWinner = result.winner === 'draw' ? 'draw' : who
      state.line = result.line
      if (result.winner !== 'draw') state.scores[who] += 1
      finishRound(prev)
    } else {
      state.turn = other(who)
      state.deadline = Date.now() + TURN_MS
      publish(prev)
    }
    return true
  }

  function startRound(roundNo) {
    const prev = snapshot()
    const first = roundNo % 2 === 1 ? state.firstOfMatch : other(state.firstOfMatch)
    state = {
      round: roundNo,
      scores: {...state.scores},
      board: emptyBoard(),
      turn: first,
      status: 'playing',
      roundWinner: null,
      matchWinner: null,
      line: null,
      deadline: Date.now() + TURN_MS,
      nextAt: 0,
      firstOfMatch: state.firstOfMatch
    }
    publish(prev)
  }

  function resetMatch() {
    const prev = snapshot()
    const firstOfMatch = Math.random() < 0.5 ? 'host' : 'guest'
    state = {
      round: 1,
      scores: {host: 0, guest: 0},
      board: emptyBoard(),
      turn: firstOfMatch,
      status: 'playing',
      roundWinner: null,
      matchWinner: null,
      line: null,
      deadline: Date.now() + TURN_MS,
      nextAt: 0,
      firstOfMatch
    }
    publish(prev)
    maybeAIMove()
  }

  function maybeAIMove() {
    if (!isAI || dead) return
    if (!state || state.status !== 'playing' || state.turn !== 'guest') return
    clearTimeout(aiTimer)
    aiTimer = setTimeout(() => {
      if (dead || !state || state.status !== 'playing' || state.turn !== 'guest') return
      const cell = aiMove(state.board, 'O', 'X')
      applyMove('guest', cell)
    }, 380 + Math.random() * 620)
  }

  function tick() {
    if (dead || !state) return
    const remain = state.status === 'playing' ? Math.max(0, state.deadline - Date.now()) : 0
    onTick?.(remain)
    if (role !== 'host') return
    if (state.status === 'playing' && remain <= 0) {
      handleTimeout()
    } else if (state.status === 'round-ended' && Date.now() >= state.nextAt) {
      startRound(state.round + 1)
    }
  }

  function start() {
    timer = setInterval(tick, 160)
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', onVisible)
    }
    if (role === 'host' && !state) resetMatch()
  }

  /**
   * 断线重连 / 房主迁移时恢复上一次的权威状态。
   * swap = true 表示房主和客方身份对调，棋盘上的 X/O、比分和回合都要一起换。
   */
  function restore(snapshot, {swap = false} = {}) {
    if (!snapshot) return
    const swapWho = who => (who === 'host' ? 'guest' : who === 'guest' ? 'host' : who)
    const swapMark = mark => (mark === 'X' ? 'O' : mark === 'O' ? 'X' : mark)
    const remaining =
      snapshot.remaining ?? (snapshot.deadline ? Math.max(0, snapshot.deadline - Date.now()) : TURN_MS)

    let next = {
      round: snapshot.round || 1,
      scores: {...(snapshot.scores || {host: 0, guest: 0})},
      board: [...(snapshot.board || emptyBoard())],
      turn: snapshot.turn === 'guest' ? 'guest' : 'host',
      status: snapshot.status || 'playing',
      roundWinner: snapshot.roundWinner ?? null,
      matchWinner: snapshot.matchWinner ?? null,
      line: snapshot.line ? [...snapshot.line] : null,
      deadline: Date.now() + Math.max(0, remaining),
      nextAt: snapshot.status === 'round-ended' ? Date.now() + ROUND_BREAK_MS : 0,
      firstOfMatch: snapshot.firstOfMatch === 'guest' ? 'guest' : 'host'
    }

    if (swap) {
      next = {
        ...next,
        scores: {host: next.scores.guest, guest: next.scores.host},
        board: next.board.map(swapMark),
        turn: swapWho(next.turn),
        roundWinner: swapWho(next.roundWinner),
        matchWinner: swapWho(next.matchWinner),
        firstOfMatch: swapWho(next.firstOfMatch)
      }
    }

    state = next
    publish(null)
    maybeAIMove()
  }

  function onVisible() {
    if (!document.hidden) tick()
  }

  function receive(msg) {
    if (dead || !msg) return
    // 后台标签页的定时器会被节流，收到消息时顺便结算一次超时/换局
    if (role === 'host') tick()
    if (msg.t === 'g:move') {
      if (role !== 'host' || !state) return
      if (msg.round !== state.round) return
      applyMove('guest', msg.cell)
      return
    }
    if (msg.t === 'g:state') {
      if (role !== 'guest' || !msg.s) return
      const prev = snapshot()
      pendingMove = false
      state = {
        round: msg.s.round,
        scores: {...msg.s.scores},
        board: [...msg.s.board],
        turn: msg.s.turn,
        status: msg.s.status,
        roundWinner: msg.s.roundWinner,
        matchWinner: msg.s.matchWinner,
        line: msg.s.line,
        deadline: Date.now() + Math.max(0, msg.s.remaining ?? TURN_MS),
        nextAt: 0,
        firstOfMatch: state?.firstOfMatch ?? 'host'
      }
      const pub = publicState()
      onState?.(pub)
      emitTransitions(prev, pub)
      return
    }
    if (msg.t === 'g:rematch') {
      if (role !== 'host') return
      resetMatch()
    }
  }

  function localMove(cell) {
    if (dead) return
    if (role === 'host') {
      if (applyMove('host', cell)) maybeAIMove()
      return
    }
    if (!state || state.status !== 'playing' || state.turn !== 'guest' || pendingMove) return
    if (state.board[cell]) return
    pendingMove = true
    send?.({t: 'g:move', cell, round: state.round})
    setTimeout(() => {
      pendingMove = false
    }, 1800)
  }

  function requestRematch() {
    if (dead) return
    if (role === 'host') {
      resetMatch()
      return
    }
    if (!state || state.status !== 'match-over') return
    send?.({t: 'g:rematch'})
    onEvent?.({type: 'rematch-wait'})
  }

  function destroy() {
    dead = true
    clearInterval(timer)
    clearTimeout(aiTimer)
    timer = null
    aiTimer = null
    if (typeof document !== 'undefined' && document.removeEventListener) {
      document.removeEventListener('visibilitychange', onVisible)
    }
  }

  return {
    start,
    restore,
    receive,
    localMove,
    requestRematch,
    destroy,
    isAI,
    role,
    getState: () => state
  }
}
