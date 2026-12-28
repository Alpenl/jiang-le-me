import { buildRequest, parseNumbers } from 'lmfpd-sdk'
import { gateway, type Entry } from './catalog'
import { verifyUsage } from './usage'
import type { Task, Report } from './schema'

const decoder = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
export function routeStatus(pin: string, value: string | null): Task['route'] {
  if (!value) return 'unknown'
  return value === pin || decoder(value) === pin ? 'confirmed' : 'mismatch'
}
export function parsePayload(data: any) {
  if (data.error || ['error', 'response.failed', 'response.incomplete'].includes(data.type))
    throw Error('上游返回错误或输出不完整')
  const root = data.response ?? data.message ?? data
  const choice = data.choices?.[0]
  const stop = choice?.finish_reason ?? data.delta?.stop_reason
  if (['length', 'max_tokens', 'content_filter'].includes(stop)) throw Error('上游限制了输出')
  const text =
    choice?.delta?.content ??
    choice?.message?.content ??
    (data.type === 'response.output_text.delta'
      ? data.delta
      : data.type === 'content_block_delta' && data.delta?.type === 'text_delta'
        ? data.delta.text
        : data.type === 'content_block_start'
          ? data.content_block?.text
          : '')
  const output = root.output?.flatMap?.((i: any) => i.content ?? []) ?? root.content
  const full =
    data.type === 'response.output_text.done'
      ? data.text
      : Array.isArray(output)
        ? output.map((x) => x.text ?? '').join('')
        : ''
  const usage = root.usage ?? data.usage
  return {
    model: root.model,
    text: typeof text === 'string' ? text : '',
    full,
    tokens:
      usage?.total_tokens ??
      (usage?.input_tokens != null && usage?.output_tokens != null
        ? usage.input_tokens + usage.output_tokens
        : undefined),
    end: ['message_stop', 'response.completed'].includes(data.type),
  }
}

type Options = { directory?: Entry[]; send?: typeof fetch; stallMs?: number; firstMs?: number }
export async function sample(
  report: Report,
  task: Task,
  pin: string,
  signal: AbortSignal,
  opts: Options = {},
) {
  const begin = Date.now()
  task.started = begin
  task.status = 'running'
  const age = () => Date.now() - begin
  const guard = new AbortController()
  const stop = AbortSignal.any([guard.signal, signal])
  const limit = opts.firstMs ?? report.timeout * 1000
  const stall = opts.stallMs ?? 30_000
  const abort = (msg: string) => guard.abort(new Error(msg))
  const hard = setTimeout(() => abort('样本总时限已到'), Math.max(240_000, limit + 90_000))
  let progress = setTimeout(
    () => abort(task.kind === 'fingerprint' ? '等待首个有效数字超时' : '等待答案超时'),
    limit,
  )
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  const cancel = () => {
    reader?.cancel().catch(() => {})
  }
  stop.addEventListener('abort', cancel, { once: true })
  try {
    stop.throwIfAborted()
    if (!pin) throw Error('缺少账号标识')
    const req = buildRequest(
      {
        baseUrl: gateway,
        apiKey: 'magpie',
        api: report.model.api,
        model: report.model.id,
        effort: report.effort || undefined,
        stream: true,
      },
      task.prompt,
    )
    if ('error' in req || !req.url.startsWith(gateway + '/')) throw Error('模型请求配置不受支持')
    const headers = new Headers(req.headers)
    headers.set('X-Magpie-Account', encodeURIComponent(pin))
    const res = await (opts.send ?? fetch)(req.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(req.body),
      signal: stop,
      redirect: 'error',
      proxy: '',
      timeout: false,
    })
    task.route = routeStatus(pin, res.headers.get('x-magpie-account'))
    if (task.route !== 'unknown') task.routeSource = 'header'
    if (!res.ok || task.route === 'mismatch' || !res.body) {
      await res.body?.cancel().catch(() => {})
      throw Error(
        !res.ok
          ? 'HTTP ' + res.status + (res.status === 429 ? ' · 受限' : res.status === 401 ? ' · 需登录' : '')
          : task.route === 'mismatch'
            ? '应答账号不匹配，已排除'
            : '响应为空',
      )
    }
    let responseId: string | undefined
    let size = 0,
      buffer = '',
      ended = false
    const take = (json: string) => {
      if (!json.trim() || ended) return
      if (json.trim() === '[DONE]') {
        ended = true
        return
      }
      const payload = JSON.parse(json)
      const id = payload.response?.id ?? payload.message?.id ?? payload.id
      if (typeof id === 'string' && !responseId) responseId = id
      const part = parsePayload(payload)
      if (typeof part.model === 'string') task.model = part.model.slice(0, 120)
      if (Number.isFinite(part.tokens)) task.tokens = part.tokens
      ended = part.end
      const text = part.text || (!task.text ? part.full : '')
      if (!text) return
      task.firstText ??= age()
      task.text += text
      if (task.text.length > 32_000) throw Error('输出超过长度上限')
      const next =
        task.kind === 'fingerprint'
          ? parseNumbers(task.text.replace(/\d+$/, '')).length
          : task.text.trim().length
      if (next > task.count) {
        task.count = next
        clearTimeout(progress)
        progress = setTimeout(
          () => abort(task.kind === 'fingerprint' ? '连续 30 秒没有新增数字' : '连续 30 秒没有新增答案'),
          stall,
        )
      }
    }
    const sse = res.headers.get('content-type')?.toLowerCase().includes('text/event-stream')
    const frame = (raw: string) =>
      take(
        raw
          .split(/\r\n|\r|\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart())
          .join('\n'),
      )
    reader = res.body.getReader()
    const dec = new TextDecoder()
    while (!ended) {
      stop.throwIfAborted()
      const { value, done } = await reader.read()
      stop.throwIfAborted()
      if (done) {
        buffer += dec.decode()
        break
      }
      if (!value?.length) continue
      task.firstByte ??= age()
      if ((size += value.length) > 4_000_000) throw Error('响应过大')
      buffer += dec.decode(value, { stream: true })
      if (sse) {
        const frames = buffer.split(/\r\n\r\n|\n\n|\r\r/)
        buffer = frames.pop()!
        frames.forEach(frame)
      }
    }
    if (!ended && buffer.trim()) sse ? frame(buffer) : take(buffer)
    if (task.kind === 'fingerprint') {
      const nums = parseNumbers(task.text).slice(0, task.expected)
      task.count = nums.length
      if (task.count < Math.max(80, Math.ceil(task.expected * 0.55))) throw Error('有效数字不足，可单独补测')
      if (sse && !ended && task.count < task.expected) throw Error('流提前中断')
      task.text = nums.join(', ')
    }
    const route = res.headers.get('x-magpie-route')
    if (task.route === 'unknown' && route && opts.directory) {
      clearTimeout(progress)
      clearTimeout(hard)
      task.elapsed = age()
      cancel()
      task.route = await verifyUsage({ route, response: responseId, pin, directory: opts.directory }, signal, opts.send)
      if (task.route !== 'unknown') task.routeSource = 'usage'
      if (task.route === 'mismatch') throw Error('应答账号不匹配，已排除')
    }
  } catch (e) {
    if (stop.aborted) throw stop.reason
    if (e instanceof SyntaxError) throw Error('响应格式无效')
    if (e instanceof TypeError) throw Error('网关连接异常')
    throw e
  } finally {
    task.elapsed ??= age()
    clearTimeout(hard)
    clearTimeout(progress)
    stop.removeEventListener('abort', cancel)
    cancel()
  }
}
