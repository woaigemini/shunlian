import {createMatch} from './match.js'
import {createView} from './view.js'

/**
 * 井字棋游戏插件。
 * 联机内核只要求两个能力：一个权威对局引擎，一个渲染视图。
 */
const ticTacToe = {
  id: 'tic-tac-toe',
  name: '井字棋',
  icon: '井',
  tagline: '三局两胜 · 每步 20 秒',
  badge: '2 人 · 回合制',
  rules: '3×3 棋盘，先连成一线者赢下本局，三局两胜。',
  capacity: 2,
  supportsAI: true,

  createMatch,
  createView
}

export default ticTacToe
