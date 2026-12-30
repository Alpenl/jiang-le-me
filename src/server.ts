import { homedir } from 'node:os'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { accounts, publicAccount } from './catalog'
import { Engine } from './engine'

export function serve(port: number, directory = accounts, engine?: Engine) {
  const base = join(
    process.env.MAGPIE_CONFIG_DIR ||
      join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'magpie'),
    'jiang-le-me',
  )
  if (!engine) mkdirSync(base, { recursive: true, mode: 0o700 })
  const asset = (name: string) => Bun.file(join(import.meta.dir, '..', 'web', name))
  const nonce = crypto.randomUUID()
  let service: Engine
  const listener = Bun.serve({
    hostname: '127.0.0.1',
    port,
    maxRequestBodySize: 65536,
    async fetch(req, server) {
      const url = new URL(req.url)
      const host = req.headers.get('host')
      if (!['127.0.0.1:' + server.port, 'localhost:' + server.port].includes(host || ''))
        return new Response(null, { status: 403 })
      const origin = req.headers.get('origin')
      const headers = new Headers({
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      })
      const path = url.pathname
      if (path !== '/' && (origin === 'null' || origin === 'http://' + host)) {
        headers.set('Access-Control-Allow-Origin', origin)
        headers.set('Access-Control-Allow-Headers', 'Content-Type,X-JLM')
        headers.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
      }
      const json = (obj: unknown, status = 200) => Response.json(obj, { headers, status })
      if (req.method === 'OPTIONS') return new Response(null, { headers, status: 204 })
      if (req.method === 'GET' && path === '/') {
        headers.set('Content-Type', 'text/html; charset=utf-8')
        headers.set(
          'Content-Security-Policy',
          "default-src 'none'; script-src 'self' http://" +
            host +
            "; style-src 'self' http://" +
            host +
            "; img-src 'self' data: http://" +
            host +
            "; connect-src 'self' http://" +
            host +
            "; base-uri 'none'; form-action 'none'",
        )
        return new Response((await asset('index.html').text()).replace('__JLM_SESSION__', nonce), { headers })
      }
      if (req.method === 'GET' && ['/app.js', '/app.css'].includes(path)) {
        headers.set('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'text/css')
        return new Response(asset(path.slice(1)), { headers })
      }
      if (path === '/identity') return json({ plugin: 'magpie-jiang-le-me' })
      if (req.headers.get('x-jlm') !== nonce) return json({ error: '页面已过期，请刷新' }, 403)
      try {
        if (req.method === 'GET' && path === '/accounts') return json((await directory()).map(publicAccount))
        if (req.method === 'GET' && path === '/state')
          return json(service.snapshot(url.searchParams.get('rev')))
        if (req.method === 'POST') {
          // Bun closes a request after 10 idle seconds; the reference bank takes longer on slow links.
          if (path.startsWith('/bank')) server.timeout(req, 0)
          if (path === '/start') await service.start(await req.json())
          else if (path === '/retry') await service.retry(String((await req.json()).id))
          else if (path === '/settings') service.configure(await req.json())
          else if (path === '/cancel') service.cancel()
          else if (path === '/bank') await service.load(true)
          else if (path === '/bank/update') {
            const bankResult = await service.update()
            return json({ ...service.snapshot(), bankResult })
          }
          else return json({}, 404)
          return json(service.snapshot())
        }
      } catch (e) {
        return json({ error: e instanceof Error ? e.message.slice(0, 150) : '请求异常' }, 400)
      }
      return json({}, 404)
    },
  })
  try {
    service =
      engine ?? new Engine(join(base, 'runs.sqlite'), directory, undefined, undefined, join(base, 'bank.bin'))
  } catch (e) {
    listener.stop(true)
    throw e
  }
  void service.load()
  const clock = setInterval(() => void service.tick(), 60_000)
  return {
    port: listener.port,
    stop() {
      clearInterval(clock)
      listener.stop(true)
      service.close()
    },
  }
}
