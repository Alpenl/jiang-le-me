import { serve } from '../src/server'
import { expect, test } from 'bun:test'
import { questions, grade, questionPrompt } from '../src/quiz'
import { Engine, score } from '../src/engine'
import { catalog, publicAccount } from '../src/catalog'
import { parsePayload, sample, routeStatus } from '../src/stream'
import { status, type Report, type Task } from '../src/schema'
import type { Detector } from 'lmfpd-sdk'

const list = catalog(
  ['one', 'two', 'off'].map((id) => ({
    provider: 'demo',
    pin: 'demo/' + id,
    label: id + '@example.com',
    on: id !== 'off',
    models: [{ id: 'm', native_endpoints: ['/v1/responses'], reasoning_levels: ['low'] }],
  })),
)
const targets = list.map((a) => ({ account: a.id, model: 'demo/m' }))
const input = { mode: 'ability' as const, effort: 'low', timeout: 10, targets: targets.slice(0, 2) }
const report = { model: list[0].models[0], timeout: 10, effort: 'low' } as Report
const task = (): Task => ({
  kind: 'fingerprint',
  prompt: 'Test',
  expected: 100,
  text: '',
  count: 0,
  status: 'queued',
})
const wait = async (engine: Engine) => {
  for (let i = 0; i < 100 && engine.busy; i++) await Bun.sleep(5)
  expect(engine.busy).toBeFalse()
}
const correct = (t: Task) => JSON.stringify(Object.fromEntries(t.questions!.map((q) => [q.key, q.answer])))

test('directory shows the Magpie label but excludes routing pins', () => {
  expect(list).toHaveLength(3)
  expect(list[0].models[0].api).toBe('responses')
  expect(JSON.stringify(list.map(publicAccount))).not.toContain('demo/one')
  expect(publicAccount(list[0]).name).toBe('one@example.com')
  expect(routeStatus('a/中文', encodeURIComponent('a/中文'))).toBe('confirmed')
  expect(routeStatus('a/b', null)).toBe('unknown')
})
test('generated questions have objective answers and reject missing fields', () => {
  const q = questions(() => 0)
  expect(q.map((x) => x.answer)).toEqual(['7', '18', '402', '10,10,10,10,10,10,10,10,10'])
  expect(questionPrompt(q)).toContain('JSON')
  expect(grade(q, '{"logic":7}').map((g) => g.pass)).toEqual([true, false, false, false])
  expect(() => grade(q, 'sorry')).toThrow()
})
test('two enabled accounts see the same quiz with separate pins and reports', async () => {
  const seen: string[] = [],
    prompts: string[] = []
  const e = new Engine(
    ':memory:',
    async () => list,
    async (_, t, pin) => {
      seen.push(pin)
      prompts.push(t.prompt)
      t.text = correct(t)
    },
  )
  await e.start(input)
  await wait(e)
  expect(seen).toEqual(['demo/one', 'demo/two'])
  expect(new Set(prompts).size).toBe(1)
  expect(JSON.stringify(e.snapshot().history)).not.toContain('@example.com')
  expect(e.snapshot().history.map(status)).toEqual(['通过', '通过'])
  await expect(e.start({ ...input, targets })).rejects.toThrow('账号')
  await expect(e.start({ ...input, targets: [targets[0], targets[0]] })).rejects.toThrow()
  expect(seen).toHaveLength(2)
  e.close()
})
test('a failed request can only be retried on its original account', async () => {
  let attempts = 0
  const e = new Engine(
    ':memory:',
    async () => list,
    async (_, t, pin) => {
      expect(pin).toBe(list[0].pin)
      if (!attempts++) throw Error('HTTP 429')
      t.text = correct(t)
    },
  )
  await e.start({ ...input, targets: [targets[0]] })
  await wait(e)
  const r = e.snapshot().history[0]
  expect(status(r)).toBe('请求失败')
  const retry = { id: r.id, index: 0 }
  await e.start({ ...input, retry })
  await wait(e)
  expect(e.snapshot().history).toHaveLength(1)
  expect(status(e.snapshot().history[0])).toBe('通过')
  await expect(e.start({ ...input, retry })).rejects.toThrow()
  e.close()
})
test('cancellation skips queued accounts', async () => {
  const e = new Engine(
    ':memory:',
    async () => list,
    async (_, t, pin, signal) => {
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
      signal.throwIfAborted()
    },
  )
  await e.start(input)
  await expect(e.start(input)).rejects.toThrow('进行中')
  e.cancel()
  await wait(e)
  expect(e.snapshot().active.map((r) => r.attempts)).toEqual([1, 0])
  e.close()
})
test('Responses, Messages and Chat Completions extract only visible text', () => {
  expect(parsePayload({ type: 'response.output_text.delta', delta: '7' }).text).toBe('7')
  expect(parsePayload({ type: 'content_block_delta', delta: { type: 'text_delta', text: '8' } }).text).toBe(
    '8',
  )
  expect(parsePayload({ choices: [{ delta: { content: '9' } }] }).text).toBe('9')
  expect(parsePayload({ type: 'response.reasoning.delta', delta: '77' }).text).toBe('')
  expect(() => parsePayload({ type: 'response.failed' })).toThrow()
})
test('SSE keepalive and stalled numeric output stop even if reader ignores abort', async () => {
  for (const msg of [': ping\n\n', 'data: {"type":"response.output_text.delta","delta":"12, "}\n\n']) {
    let cancelled = false
    const send = (async (url: string, init: RequestInit) => {
      expect(url).toBe('http://127.0.0.1:3425/v1/responses')
      expect(new Headers(init.headers).get('x-magpie-account')).toBe('demo%2Fone')
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(msg))
          },
          cancel() {
            cancelled = true
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      )
    }) as unknown as typeof fetch
    await expect(
      sample(report, task(), list[0].pin, new AbortController().signal, { send, firstMs: 80, stallMs: 35 }),
    ).rejects.toThrow(msg.startsWith(':') ? '首个' : '新增')
    expect(cancelled).toBeTrue()
  }
})
test('one bad routing header rejects the sample', async () => {
  const send = (async () =>
    new Response('{}', { headers: { 'x-magpie-account': 'demo/two' } })) as unknown as typeof fetch
  await expect(sample(report, task(), list[0].pin, new AbortController().signal, { send })).rejects.toThrow(
    '账号不匹配',
  )
})
test('partial ranking excludes stalled samples and never displays calibrated confidence', () => {
  const r = { ...report, tasks: [task(), task(), task()] }
  for (const t of r.tasks.slice(0, 2)) {
    t.status = 'done'
    t.text = '12, '.repeat(100)
  }
  r.tasks[2].text = '1, '.repeat(90)
  const detector = {
    analyze: (outputs: { text: string }[]) => {
      expect(outputs[2].text).toBe('')
      return {
        decision: 'partial',
        used_outputs: 2,
        results: [{ model: 'm', score: 2 }],
        prediction: 'm',
        probability_status: 'reference_calibrated',
        probability: 0.96,
      }
    },
  } as unknown as Detector
  score(r, detector)
  expect(r.rank?.probability).toBeNull()
  expect(r.rank?.status).toBe('partial')
})

test('complete email, phone and alias labels remain readable and searchable', () => {
  const labels = ['someone.with.a.long.email.address+one@example.com', '12345678900', '个人账号']
  const entries = catalog(
    labels.map((label, i) => ({ label, provider: 'demo', pin: 'id/' + i, models: ['model'] })),
  )
  expect(entries.map(publicAccount).map((a) => a.name)).toEqual(labels)
})
test('identical labels are distinct, key material and routing pins stay private', () => {
  const rows = catalog(
    ['同名', '同名', '  ', 'sensitive'].map((label, i) => ({
      label,
      provider: 'demo',
      kind: i === 3 ? 'key' : 'account',
      pin: 'private/' + i,
      models: [],
    })),
  ).map(publicAccount)
  expect(rows.map((a) => a.name)).toEqual(['同名（1）', '同名（2）', '未命名账号', 'API 密钥'])
  expect(JSON.stringify(rows)).not.toMatch(/sensitive|private\//)
})

test('host restarts invalidate old pages and reject stale requests before dispatch', async () => {
  const launch = () => serve(0, async () => list, new Engine(':memory:', async () => list))
  const first = launch()
  const page = async (port: number) => {
    const res = await fetch('http://127.0.0.1:' + port + '/', { headers: { Origin: 'null' } })
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
    return (await res.text()).match(/jlm-session" content="([^"]+)"/)![1]
  }
  const old = await page(first.port!)
  first.stop()
  const next = launch()
  try {
    const url = 'http://127.0.0.1:' + next.port
    const stale = await fetch(url + '/start', {
      method: 'POST',
      headers: { 'X-JLM': old, Origin: 'null' },
      body: JSON.stringify(input),
    })
    expect(stale.status).toBe(403)
    expect(((await stale.json()) as { error: string }).error).toBe('页面已过期，请刷新')
    const current = await page(next.port!)
    const res = await fetch(url + '/state', { headers: { 'X-JLM': current, Origin: 'null' } })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { active: unknown[] }).active).toHaveLength(0)
  } finally {
    next.stop()
  }
})
