import { readFile, writeFile } from 'node:fs/promises'

const sources = ['https://lm.ikale.io/data/', 'https://cdn.jsdmirror.com/npm/lmfpd-data@latest/']
const segment = 512 * 1024
const detector = 'shared_detector.bin'
type Bundle = { built_at: string; files: Record<string, { parts: string[]; sha256: string }> }

/** Tries each source in turn, starting from `first`, and gives up only when all of them fail. */
async function pull<T>(urls: string[], first: number, use: (url: string) => Promise<T>) {
  let last: unknown
  for (let i = 0; i < urls.length; i++)
    try {
      return await use(urls[(first + i) % urls.length]!)
    } catch (e) {
      last = e
    }
  throw last
}
async function piece(url: string, start: number, signal: AbortSignal) {
  const r = await fetch(url, {
    headers: { range: `bytes=${start}-${start + segment - 1}` },
    signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
  })
  if (!r.ok) throw Error(`HTTP ${r.status}`)
  const body = new Uint8Array(await r.arrayBuffer())
  // A server may ignore the range and send the whole file.
  if (r.status === 200) return { size: body.length, bytes: body.slice(start, start + segment) }
  const range = r.headers.get('content-range')?.match(/^bytes (\d+)-\d+\/(\d+)$/)
  if (!range || +range[1]! !== start) throw Error('Unexpected range')
  const size = +range[2]!
  if (body.length !== Math.min(segment, size - start)) throw Error('Incomplete range')
  return { size, bytes: body }
}
async function chunk(urls: string[], name: string, signal: AbortSignal) {
  const files = urls.map((u) => `${u}chunks/${name}`)
  const { size, bytes } = await pull(files, 0, (u) => piece(u, 0, signal))
  const rest = Array.from({ length: Math.max(0, Math.ceil(size / segment) - 1) }, (_, i) =>
    pull(files, i + 1, (u) => piece(u, (i + 1) * segment, signal)).then((p) => p.bytes),
  )
  return Buffer.concat([bytes, ...(await Promise.all(rest))])
}

/**
 * Writes the reference bank in the cache format `lmfpd-sdk` reads. The SDK's own download allows 120 seconds
 * for each 4 MB file over one connection, which slow links to these hosts cannot meet, so this one fetches
 * small ranges at the same time. The SDK still checks the schema when it loads the file.
 */
export async function fetchBank(
  path: string,
  urls = sources,
  signal = new AbortController().signal,
  current?: { path: string; builtAt: string },
) {
  const { raw, file } = await pull(urls, 0, async (u) => {
    signal.throwIfAborted()
    const r = await fetch(u + 'bundle.json', {
      headers: { 'Cache-Control': 'no-cache' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    })
    if (!r.ok) throw Error(`HTTP ${r.status}`)
    const raw = Buffer.from(await r.arrayBuffer())
    const bundle = JSON.parse(raw.toString()) as Bundle
    const file = bundle.files?.[detector]
    const stamp = Date.parse(bundle.built_at)
    if (!Number.isFinite(stamp) || !file?.sha256 || !Array.isArray(file.parts) || !file.parts.length)
      throw Error('Invalid reference manifest')
    if (current && stamp < Date.parse(current.builtAt)) throw Error('Stale reference manifest')
    return { raw, file }
  })
  signal.throwIfAborted()
  // Match the whole manifest and verify the cached detector. A date alone cannot
  // distinguish same-day releases or a damaged cache that needs a fresh copy.
  if (current) {
    const cache = await readFile(current.path).catch(() => null)
    signal.throwIfAborted()
    if (cache && cache.length >= 4 && cache.readUInt32LE(0) === raw.length &&
        cache.subarray(4, 4 + raw.length).equals(raw) &&
        new Bun.CryptoHasher('sha256').update(cache.subarray(4 + raw.length)).digest('hex') === file.sha256)
      return 'current'
  }
  const parts = await Promise.all(file.parts.map((p) => chunk(urls, p, signal)))
  const data = Buffer.from(await Bun.zstdDecompress(Buffer.concat(parts)))
  if (new Bun.CryptoHasher('sha256').update(data).digest('hex') !== file.sha256)
    throw Error('Checksum mismatch')
  const length = Buffer.alloc(4)
  length.writeUInt32LE(raw.length)
  signal.throwIfAborted()
  await writeFile(path, Buffer.concat([length, raw, data]))
  return 'updated'
}
