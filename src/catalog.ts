import { createHash } from 'node:crypto'
import type { Account, Model } from './schema'
export const gateway = 'http://127.0.0.1:3425/v1'
export type Entry = Account & { pin: string }

export function catalog(data: any[]): Entry[] {
  const entries = new Map<string, Entry>()
  for (const a of data) {
    if (!a.provider || typeof a.pin !== 'string' || !a.pin || !Array.isArray(a.models)) continue
    const id = createHash('sha256')
      .update(a.provider + '\n' + a.pin)
      .digest('hex')
      .slice(0, 20)
    const models: Model[] = []
    for (const item of a.models) {
      const m = typeof item === 'string' ? { id: item } : item
      if (!m?.id || (m.type && !['model', 'chat', 'text'].includes(m.type))) continue
      const name = m.id.startsWith(a.provider + '/') ? m.id : a.provider + '/' + m.id
      const eps = Array.isArray(m.native_endpoints) ? m.native_endpoints.join(' ') : ''
      if (eps && !/responses|chat\/completions|messages/i.test(eps)) continue
      if (models.some((x) => x.id === name)) continue
      const api =
        eps.includes('responses') || (!eps && a.provider === 'codex')
          ? 'responses'
          : eps.includes('messages') && !eps.includes('chat/completions')
            ? 'messages'
            : 'chat_completions'
      models.push({
        id: name,
        api,
        efforts: (m.reasoning_levels || []).filter((v: unknown) => typeof v === 'string'),
      })
    }
    const label = String(a.label || '')
      .trim()
      .replace(
        /([^\s@]+)@[^\s@]+/g,
        (_, local: string) => local.slice(0, 2) + '•••' + (local.length >= 5 ? local.slice(-2) : ''),
      )
      .replace(/(\d{3})\d{3,}(\d{4})/g, '$1••••$2')
      .slice(0, 36)
    const name = (a.kind === 'key' ? 'Key' : label || a.provider) + ' · ' + id.slice(0, 4)
    entries.set(id, { id, provider: a.provider, name, enabled: a.on === true, pin: a.pin, models })
  }
  return [...entries.values()].sort(
    (a, b) => Number(b.enabled) - Number(a.enabled) || a.provider.localeCompare(b.provider),
  )
}
export async function accounts() {
  const r = await fetch(gateway + '/magpie/accounts?models=full', {
    proxy: '',
    redirect: 'error',
    signal: AbortSignal.timeout(7000),
  })
  if (!r.ok) throw Error('账号目录不可用 · HTTP ' + r.status)
  const json: any = await r.json()
  return catalog(json.data ?? json)
}
export function publicAccount({ pin, ...rest }: Entry): Account {
  return rest
}
