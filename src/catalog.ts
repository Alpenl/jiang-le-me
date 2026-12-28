import { createHash } from 'node:crypto'
import type { Account, Model } from './schema'
export const gateway = 'http://127.0.0.1:3425/v1'
export type Entry = Account & { pin: string; displayName: string; usageNames: string[] }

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
        title: String(m.display_name || m.name || m.id),
        api,
        efforts: (m.reasoning_levels || []).filter((v: unknown) => typeof v === 'string'),
      })
    }
    // Only the live account directory carries personal labels. Reports link by stable ID.
    const label = String(a.label || '').trim()
    const displayName = a.kind === 'key' ? 'API 密钥' : label || '未命名账号'
    const name = a.provider + ' · ' + id.slice(0, 4)
    entries.set(id, {
      id,
      provider: a.provider,
      providerName: String(a.providerName || a.provider),
      name,
      displayName,
      enabled: a.on === true,
      pin: a.pin,
      // Keep the original label private, before duplicate display labels get numbers.
      usageNames: [a.id, a.pin, a.kind === 'key' ? '' : label].filter(
        (v): v is string => typeof v === 'string' && !!v,
      ),
      models,
    })
  }
  // Disambiguate only identical labels within one provider, never expose a routing pin.
  const groups = new Map<string, Entry[]>()
  for (const entry of entries.values()) {
    const key = JSON.stringify([entry.provider, entry.displayName])
    const group = groups.get(key) ?? []
    group.push(entry)
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    if (group.length > 1)
      group.forEach((entry, i) => {
        entry.displayName += '（' + (i + 1) + '）'
      })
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
export function publicAccount({ pin, displayName, usageNames, ...rest }: Entry): Account {
  return { ...rest, name: displayName }
}
