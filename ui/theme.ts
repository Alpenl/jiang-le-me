// The service runs in the same frame as the launcher. The bridge belongs to
// its previous document, so keep listening to Magpie's window theme events.
type Theme = { dark: boolean; wall?: boolean; tokens: Record<string, string> }
function paint(t: Theme) {
  if (typeof t?.dark !== 'boolean' || !t.tokens) return
  const root = document.documentElement
  root.dataset.theme = t.dark ? 'dark' : 'light'
  root.style.colorScheme = root.dataset.theme
  root.toggleAttribute('data-magpie-wall', !!t.wall)
  for (const k of [
    'bg',
    'pane',
    'card',
    'fg',
    'fg-2',
    'muted',
    'line',
    'accent',
    'accent-soft',
    'accent-fg',
    'green',
    'red',
    'amber',
    'font',
    'code',
  ]) {
    const value = t.tokens[k]
    if (
      typeof value === 'string' &&
      CSS.supports(k === 'font' || k === 'code' ? 'font-family' : 'color', value)
    )
      root.style.setProperty('--magpie-' + k, value)
  }
}
if (parent !== window) {
  try {
    paint(JSON.parse(decodeURIComponent(location.hash.slice(1))))
  } catch {}
  window.addEventListener('message', (e) => {
    if (e.source === parent && e.data?.magpie === 1 && e.data.event === 'theme') paint(e.data.data)
  })
}
