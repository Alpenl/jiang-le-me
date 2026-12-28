async function launch() {
  const host = window.magpie
  if (!host) throw Error('请从 Magpie 侧栏打开「降了么」。')
  await host.ready
  const options = await host.options.get().catch(() => ({}))
  const port = Number(options.port ?? 43892)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('请检查插件端口设置。')
  // The static plugin page has connect-src 'none'. Navigate its own frame only.
  const target = new URL(host.service || 'http://127.0.0.1:' + port + '/', location.href)
  if (!target.pathname.endsWith('/')) target.pathname += '/'
  target.hash = encodeURIComponent(
    JSON.stringify({ dark: host.theme.dark, wall: host.theme.wall, tokens: host.theme.tokens }),
  )
  location.replace(target.href)
}
launch().catch((e) => (document.querySelector('#msg').textContent = e.message))
