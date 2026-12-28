import { gateway, type Entry } from './catalog'
import type { Task } from './schema'

type Route = NonNullable<Task['route']>
type Evidence = {
  route: string
  response?: string
  pin: string
  directory: Entry[]
}

/** Treat a missing, ambiguous or unsupported usage lookup as unknown, never as a swap. */
export function usageRoute(data: any, { route, response, pin, directory }: Evidence): Route {
  const rows = data?.rows
  if (!Array.isArray(rows) || data.total !== rows.length || !rows.length) return 'unknown'
  if (rows.some((r) => !r || String(r.route_id) !== route)) return 'unknown'
  const good = rows.filter((r) => r.status >= 200 && r.status < 300)
  if (good.length !== 1) return 'unknown'
  const row = good[0]
  if (response && row.response_id && response !== row.response_id) return 'unknown'
  const account = row.providerAccount
  if (typeof account !== 'string' || !account) return 'unknown'
  const matches = directory.filter((e) =>
    e.provider === row.provider && e.usageNames?.includes(account))
  if (matches.length !== 1) return 'unknown'
  return matches[0].pin === pin ? 'confirmed' : 'mismatch'
}

/** The gateway records a stream at completion. Only retry the read-only lookup. */
export async function verifyUsage(
  evidence: Evidence,
  signal: AbortSignal,
  send: typeof fetch = fetch,
): Promise<Route> {
  if (!/^[1-9]\d{0,18}$/.test(evidence.route)) return 'unknown'
  const url = gateway + '/magpie/usage/requests?period=last:24h&route=' + evidence.route + '&limit=8'
  const stop = AbortSignal.any([signal, AbortSignal.timeout(2200)])
  try {
    for (const delay of [0, 120, 350]) {
      if (delay) await Bun.sleep(delay)
      stop.throwIfAborted()
      const res = await send(url, { proxy: '', redirect: 'error', signal: stop })
      if (!res.ok) return 'unknown'
      const data: any = await res.json()
      if (data?.rows?.length !== 0) return usageRoute(data, evidence)
    }
  } catch {
    signal.throwIfAborted()
  }
  return 'unknown'
}
