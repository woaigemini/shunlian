export const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6]
]

export function emptyBoard() {
  return Array(9).fill('')
}

// 返回 {winner: 'X' | 'O' | 'draw', line} 或 null
export function resultOf(board) {
  for (const line of LINES) {
    const [a, b, c] = line
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return {winner: board[a], line}
    }
  }
  if (board.every(Boolean)) return {winner: 'draw', line: null}
  return null
}

function minimax(board, turn, me, them, depth) {
  const result = resultOf(board)
  if (result) {
    if (result.winner === 'draw') return 0
    return result.winner === me ? 10 - depth : depth - 10
  }
  let best = turn === me ? -Infinity : Infinity
  for (let i = 0; i < 9; i++) {
    if (board[i]) continue
    board[i] = turn
    const score = minimax(board, turn === me ? them : me, me, them, depth + 1)
    board[i] = ''
    best = turn === me ? Math.max(best, score) : Math.min(best, score)
  }
  return best
}

export function bestMove(board, me, them) {
  let bestScore = -Infinity
  const pool = []
  for (let i = 0; i < 9; i++) {
    if (board[i]) continue
    board[i] = me
    const score = minimax(board, them, me, them, 1)
    board[i] = ''
    if (score > bestScore) {
      bestScore = score
      pool.length = 0
      pool.push(i)
    } else if (score === bestScore) {
      pool.push(i)
    }
  }
  return pool[Math.floor(Math.random() * pool.length)]
}

function randomEmpty(board) {
  const empty = []
  for (let i = 0; i < 9; i++) if (!board[i]) empty.push(i)
  return empty[Math.floor(Math.random() * empty.length)]
}

// AI 留一点破绽，避免每局都是平局
export function aiMove(board, me, them) {
  if (Math.random() < 0.28) return randomEmpty(board)
  return bestMove(board, me, them)
}
