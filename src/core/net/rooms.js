// 房间命名由联机内核统一生成，游戏只提供自己的 id
export const ROOM_SCHEMA = 'v3'

export function lobbyRoom(gameId) {
  return `lobby-${ROOM_SCHEMA}-${gameId}`
}

export function roomIdForCode(gameId, code) {
  return `table-${gameId}-${code}`
}

export function passwordForCode(gameId, code) {
  return `shunlian-room:${gameId}:${code}`
}
