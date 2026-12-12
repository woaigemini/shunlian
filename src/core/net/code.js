export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function normalizeCode(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z2-9]/g, '')
    .replace(/[IO01]/g, '')
    .slice(0, 6)
}

export function makeCode() {
  const bytes = new Uint8Array(6)
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  return Array.from(bytes, b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
}

export function inviteLink(gameId, code) {
  const base = location.href.split('#')[0]
  return `${base}#/g/${gameId}/r/${code}`
}

// 新格式：#/g/<gameId>/r/<code>；旧格式 #/r/<code> 兼容为默认游戏
export function parseInviteRoute() {
  const withGame = location.hash.match(/^#\/g\/([a-z0-9-]+)\/r\/([A-Za-z0-9]{6})$/)
  if (withGame) return {gameId: withGame[1], code: normalizeCode(withGame[2])}
  const legacy = location.hash.match(/^#\/r\/([A-Za-z0-9]{6})$/)
  if (legacy) return {gameId: '', code: normalizeCode(legacy[1])}
  return null
}
