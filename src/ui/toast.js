const host = document.getElementById('toaster')

export function toast(text, kind = 'info') {
  if (!host) return
  const el = document.createElement('div')
  el.className = `toast ${kind}`
  el.textContent = text
  host.appendChild(el)
  setTimeout(() => {
    el.classList.add('out')
    setTimeout(() => el.remove(), 300)
  }, 3000)
}
