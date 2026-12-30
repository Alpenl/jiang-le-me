import { summaryOf } from '../src/schema'
import { usageRoute, verifyUsage } from '../src/usage'
import { Database } from 'bun:sqlite'
import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from '../src/server'
import { expect, test } from 'bun:test'
import { questions, grade, questionPrompt, initialQuiz, selectedQuiz, parseQuiz, candy } from '../src/quiz'
import { Engine, parseSettings, score } from '../src/engine'
import { catalog, publicAccount } from '../src/catalog'
import { parsePayload, sample, routeStatus } from '../src/stream'
import { command } from '../src/notify'
import { fetchBank } from '../src/bank'
import { calls, defaults, modelsOf, sameModel, schedulePlan, verdict, type Auto, type Report, type Task } from '../src/schema'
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
const input = { mode: 'ability' as const, effort: 'low', timeout: 10, parallel: 1, targets: targets.slice(0, 2) }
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
  expect(e.snapshot().history!.map((r) => verdict(r).label)).toEqual(['答题正常', '答题正常'])
  await expect(e.start({ ...input, targets })).rejects.toThrow('账号')
  await expect(e.start({ ...input, targets: [targets[0], targets[0]] })).rejects.toThrow('不重复')
  for (const parallel of [0, 11, 1.5]) await expect(e.start({ ...input, parallel })).rejects.toThrow('同时')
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
  const r = e.snapshot().history![0]
  expect(verdict(r)).toEqual({ kind: 'fail', label: '没测成', why: 'HTTP 429' })
  await e.retry(r.id)
  await wait(e)
  expect(e.snapshot().history).toHaveLength(1)
  expect(verdict(e.snapshot().history![0]).kind).toBe('ok')
  await expect(e.retry(r.id)).rejects.toThrow('没有需要补测')
  await expect(e.retry('missing')).rejects.toThrow('找不到')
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

test('solution steps lead to the answer and never reach the model', () => {
  for (let i = 0; i < 200; i++) {
    const q = questions()
    for (const x of q) {
      expect(x.steps!.at(-1)!.value).toBe(x.answer || '空字符串')
      for (const s of x.steps!)
        if (x.key === 'logic' || x.key === 'code' || x.key === 'math')
          expect(String(new Function('return ' + s.calc.replace('−', '-').replaceAll('×', '*'))())).toBe(
            s.value,
          )
    }
    expect(String(new Function(q[1].code + ' return x')())).toBe(q[1].answer)
    const sent = questionPrompt(q)
    for (const s of q.flatMap((x) => x.steps!)) expect(sent).not.toContain(s.text)
  }
})

/** Replaces the reference bank: replies starting with 9 look like another model. */
const bank = (known = true) => ({
  builtAt: 'bank-1',
  analyze: (outputs: { text: string }[]) => {
    const used = outputs.filter((o) => o.text).length
    const top = outputs[0].text.startsWith('9') ? 'other' : known ? 'm' : 'stranger'
    const names = known ? [top, top === 'm' ? 'other' : 'm'] : [top, 'other']
    return {
      decision: used === 3 ? 'scored' : 'partial',
      used_outputs: used,
      results: names.map((model, i) => ({ model, family: 'f', score: 2 - i, probability: i ? 0.05 : 0.95 })),
      prediction: top,
      probability_status: used === 3 ? 'reference_calibrated' : 'unavailable',
      probability: used === 3 ? 0.95 : null,
    }
  },
})
function rig(reply: (pin: string, t: Task) => string, known = true) {
  const alerts: string[] = []
  const engine = new Engine(
    ':memory:',
    async () => list,
    async (_, t, pin) => {
      t.text = t.kind === 'ability' ? correct(t) : reply(pin, t)
    },
    async (title, body) => {
      alerts.push(title + '|' + body)
    },
  )
  ;(engine as unknown as { detector: unknown }).detector = bank(known)
  return { engine, alerts }
}
const lite = { ...input, mode: 'lite' as const, targets: [targets[0]] }

test('economy mode stops after one matching sample and escalates otherwise', async () => {
  const good = rig(() => '1')
  await good.engine.start(lite)
  await wait(good.engine)
  const [a] = good.engine.snapshot().history!
  expect([a.attempts, a.rank?.status, a.rank?.probability, verdict(a).label]).toEqual([
    2,
    'quick',
    null,
    '没降',
  ])
  good.engine.close()

  const bad = rig(() => '9')
  await bad.engine.start(lite)
  await wait(bad.engine)
  const [b] = bad.engine.snapshot().history!
  expect([b.attempts, b.tasks.length, b.rank?.status]).toEqual([4, 4, 'different'])
  expect(verdict(b)).toEqual({ kind: 'drop', label: '疑似降了', why: '更像 other' })
  bad.engine.close()

  // More samples cannot settle a model the bank does not hold.
  const odd = rig(() => '1', false)
  await odd.engine.start(lite)
  await wait(odd.engine)
  const [c] = odd.engine.snapshot().history!
  expect([c.attempts, verdict(c).label, verdict(c).why]).toEqual([2, '拿不准', '参考库里没有这个模型'])
  odd.engine.close()
})

const hour = 3_600_000
const schedule = (auto: Partial<Auto>) => ({ ...defaults, auto: { ...defaults.auto, on: true, ...auto } })
test('the schedule runs when due and reports only a new drop', async () => {
  let reply = '1'
  const { engine, alerts } = rig((pin) => (pin === 'demo/one' ? reply : '1'))
  const run = async (at: number) => {
    await engine.tick(at)
    await wait(engine)
  }
  engine.configure(schedule({ hours: 6 }), 0)
  await run(5 * hour)
  expect(engine.snapshot().history).toHaveLength(0)
  await run(6 * hour)
  // The disabled account is left out.
  expect(engine.snapshot().history).toHaveLength(2)
  expect(engine.snapshot().history!.every((r) => r.auto)).toBeTrue()
  expect(engine.snapshot().next).toBe(12 * hour)
  expect(alerts).toHaveLength(0)
  reply = '9'
  await run(12 * hour)
  expect(alerts).toEqual(['1 个账号疑似降了|one@example.com。打开「降了么」查看报告。'])
  await run(18 * hour)
  expect(alerts).toHaveLength(1)
  reply = '1'
  await run(24 * hour)
  reply = '9'
  engine.configure(schedule({ hours: 6, notify: false }))
  await run(30 * hour)
  expect(alerts).toHaveLength(1)
  engine.configure({ ...defaults })
  expect(engine.snapshot().next).toBeUndefined()
  engine.close()
})
test('a schedule that cannot start explains itself and tries again', async () => {
  const engine = new Engine(':memory:', async () => {
    throw Error('账号目录不可用')
  })
  engine.configure(schedule({}), 0)
  await engine.tick(12 * hour)
  expect(engine.busy).toBeFalse()
  expect(engine.snapshot().issue).toContain('账号目录不可用')
  expect(engine.snapshot().next).toBeLessThan(13 * hour)
  engine.close()
})
test('settings survive a restart and invalid ones are refused', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'jlm-')), 'runs.sqlite')
  const first = new Engine(path, async () => list)
  const wanted = {
    ...schedule({ hours: 24, accounts: [list[0].id] }),
    choice: { group: { demo: ['demo/m'] }, own: {} },
  }
  first.configure(wanted, 0)
  for (const auto of [{ hours: 0.25 }, { mode: 'other' }, { accounts: [1] }, { on: 'yes' }])
    expect(() => first.configure({ ...wanted, auto: { ...wanted.auto, ...auto } })).toThrow('设置')
  first.close()
  const second = new Engine(path, async () => list)
  expect(second.snapshot().settings).toEqual(wanted)
  expect(second.snapshot().next).toBe(24 * hour)
  second.close()
})
test('history is sent once per revision and keeps eight runs per account and model', async () => {
  const { engine } = rig(() => '1')
  for (let i = 0; i < 10; i++) {
    await engine.start({ ...input, targets: [targets[0]] })
    await wait(engine)
  }
  const full = engine.snapshot()
  expect(full.history).toHaveLength(8)
  expect(engine.snapshot(full.rev).history).toBeUndefined()
  await engine.start({ ...input, targets: [targets[1]] })
  await wait(engine)
  expect(engine.snapshot(full.rev).history).toHaveLength(9)
  engine.close()
})
test('an account keeps its own model, then follows the group, then its first model', () => {
  const model = (id: string) => ({ id, api: 'responses' as const, efforts: [] })
  const make = (id: string, ids: string[]) => ({ ...publicAccount(list[0]), id, models: ids.map(model) })
  const all = [make('a', ['x', 'y']), make('b', ['x', 'y']), make('c', ['z'])]
  const ids = (choice: Parameters<typeof modelsOf>[2]) =>
    all.map((a) => modelsOf(a, all, choice).map((m) => m.id))
  expect(ids({ group: { demo: ['y'] }, own: { b: ['x'] } })).toEqual([['y'], ['x'], ['z']])
  expect(ids({ group: { demo: ['x', 'y'] }, own: {} })).toEqual([['x', 'y'], ['x', 'y'], ['z']])
  expect(ids({ group: {}, own: { b: ['gone'] } })[1]).toEqual(['x'])
})
test('one model name saved by an earlier release still opens', () => {
  const old = { ...defaults, choice: { group: { demo: 'x' }, own: { a: 'y' } } }
  expect(parseSettings(old).choice).toEqual({ group: { demo: ['x'] }, own: { a: ['y'] } })
  expect(() => parseSettings({ ...defaults, choice: { group: { demo: [1] }, own: {} } })).toThrow('设置')
})
test('accounts run side by side while the models of one account take turns', async () => {
  const many = catalog(
    ['a', 'b', 'c', 'd'].map((id) => ({
      provider: 'demo',
      pin: 'demo/' + id,
      label: id,
      on: true,
      models: ['m', 'n'].map((id) => ({ id, native_endpoints: ['/v1/responses'] })),
    })),
  )
  const live = new Map<string, number>()
  let most = 0
  const e = new Engine(
    ':memory:',
    async () => many,
    async (r, t, pin) => {
      live.set(pin, (live.get(pin) ?? 0) + 1)
      expect(live.get(pin)).toBe(1)
      expect(many.find((a) => a.pin === pin)!.id).toBe(r.account)
      most = Math.max(most, live.size)
      await Bun.sleep(5)
      live.delete(pin)
      t.text = correct(t)
    },
  )
  const all = many.flatMap((a) => a.models.map((m) => ({ account: a.id, model: m.id })))
  for (const [parallel, seen] of [
    [1, 1],
    [3, 3],
    [10, 4],
  ]) {
    most = 0
    await e.start({ ...input, effort: '', targets: all, parallel })
    await wait(e)
    expect(most).toBe(seen)
    expect(e.snapshot().active.every((r) => verdict(r).kind === 'ok')).toBeTrue()
  }
  expect(e.snapshot().history).toHaveLength(24)
  e.close()
})
test('stopping a parallel batch settles every account', async () => {
  const e = new Engine(
    ':memory:',
    async () => list,
    async (_, t, pin, signal) => {
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
      signal.throwIfAborted()
    },
  )
  await e.start({ ...input, parallel: 2 })
  expect(e.snapshot().active.map((r) => r.attempts)).toEqual([1, 1])
  e.cancel()
  await wait(e)
  expect(e.snapshot().active.every((r) => r.ended && verdict(r).why === '中途停止')).toBeTrue()
  e.close()
})
test('notification text is passed as data on every platform', () => {
  const evil = '"; do shell script "x" <b>'
  for (const os of ['darwin', 'linux', 'win32'] as const) {
    const args = command('标题', evil, os)
    expect(args.filter((x) => x.includes('do shell script') && x !== evil)).toEqual(
      os === 'linux' ? ['"; do shell script "x" &lt;b&gt;'] : [],
    )
  }
})
test('provider spellings of one model match the reference bank', () => {
  for (const id of ['kiro-2/claude-opus-4-6', 'claude-opus-4.6', 'Claude-Opus-4-6-20260205'])
    expect(sameModel(id, 'claude-opus-4.6')).toBeTrue()
  expect(sameModel('a/gpt-5.4-mini-2026-03-17', 'gpt-5.4-mini')).toBeTrue()
  expect(sameModel('ds/deepseek-v4.1-flash', 'deepseek-v4.1-flash-1214')).toBeTrue()
  expect(sameModel('deepseek-v4.1-flash-20261214', 'deepseek-v4.1-flash-1214')).toBeTrue()
  for (const [a, b] of [
    ['claude-opus-5', 'claude-opus-4-5'],
    ['deepseek-v4.1-flash-1017', 'deepseek-v4.1-flash-1214'],
    ['deepseek-v4.1-flash', 'deepseek-v4-flash-0731'],
    ['deepseek-v4.1-flash', 'deepseek-v4.1-pro'],
    ['mistral-large', 'mistral-large-2512'],
  ])
    expect(sameModel(a, b)).toBeFalse()
})
test('releases of one model share a verdict', async () => {
  const judge = (model: string, odds: Record<string, number>) => {
    const r = {
      ...report,
      mode: 'fingerprint',
      model: { ...report.model, id: model },
      tasks: [1, 2, 3].map(() => ({ kind: 'fingerprint', status: 'done', text: '', expected: 1 })),
    } as unknown as Report
    const results = Object.entries(odds).map(([model, probability]) => ({ model, probability, score: 1 }))
    score(r, {
      analyze: () => ({
        results,
        prediction: results[0].model,
        probability: results[0].probability,
        probability_status: 'reference_calibrated',
        used_outputs: 3,
        decision: 'scored',
      }),
    } as unknown as Detector)
    return r
  }
  const [plain, late, old] = ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash-1017']
  const r = judge('ds/' + plain, { [late]: 0.6, [plain]: 0.35, 'gpt-5.5': 0.05 })
  expect([r.rank!.status, r.rank!.top]).toEqual(['match', late])
  expect(r.rank!.probability).toBeCloseTo(0.95)
  expect(judge(late, { [old]: 0.9, [plain]: 0.05, [late]: 0.05 }).rank!.status).toBe('different')
  // The undated entry may be the declared release, so it does not count against it.
  expect(judge(late, { [old]: 0.6, [plain]: 0.35, [late]: 0.05 }).rank!.status).toBe('unknown')
  expect(judge('gpt-5.5', { [late]: 0.5, [plain]: 0.45, 'gpt-5.5': 0.05 }).rank!.status).toBe('different')

  // A report an earlier release saved as a drop.
  const path = join(tmpdir(), crypto.randomUUID() + '.sqlite')
  new Engine(path).close()
  const db = new Database(path)
  const saved = { ...r, id: 'x', account: 'a', started: 1, rank: { ...r.rank!, status: 'different' } }
  db.run('INSERT INTO runs VALUES(?,?,?)', ['x', 1, JSON.stringify(saved)])
  db.close()
  const e = new Engine(path)
  expect(verdict(e.snapshot().history![0]).kind).toBe('ok')
  e.close()
  await rm(path)
})
test('the reference bank is assembled from ranges and rejected when it is damaged', async () => {
  const data = crypto.getRandomValues(new Uint8Array(65536))
  const packed = Buffer.concat(await Promise.all(Array.from({ length: 20 }, () => Bun.zstdCompress(data))))
  const whole = Buffer.concat(Array.from({ length: 20 }, () => data))
  const cut = 700_000
  const files: Record<string, Buffer> = { a: packed.subarray(0, cut), b: packed.subarray(cut) }
  let sha256 = new Bun.CryptoHasher('sha256').update(whole).digest('hex')
  let failing = 0
  const host = (ranges: boolean, down = false) =>
    Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(req) {
        const name = new URL(req.url).pathname
        if (name === '/bundle.json')
          return Response.json({ built_at: '2026-12-27T08:00:00Z', files: { 'shared_detector.bin': { parts: ['a', 'b'], sha256 } } })
        if (down && ++failing) return new Response('', { status: 503 })
        const file = files[name.replace('/chunks/', '')]!
        if (!ranges) return new Response(new Uint8Array(file))
        const [from, to] = req.headers.get('range')!.slice(6).split('-').map(Number) as [number, number]
        const end = Math.min(to + 1, file.length)
        return new Response(new Uint8Array(file.subarray(from, end)), {
          status: 206,
          headers: { 'content-range': `bytes ${from}-${end - 1}/${file.length}` },
        })
      },
    })
  const hosts = [host(true, true), host(true), host(false)]
  const urls = hosts.map((h) => `http://127.0.0.1:${h.port}/`)
  const path = join(tmpdir(), crypto.randomUUID())
  try {
    for (const use of [urls.slice(0, 2), [urls[2]!]]) {
      await fetchBank(path, use)
      const saved = Buffer.from(await Bun.file(path).arrayBuffer())
      expect(saved.subarray(4 + saved.readUInt32LE(0)).equals(whole)).toBe(true)
    }
    expect(failing).toBeGreaterThan(0)
    sha256 = 'wrong'
    await expect(fetchBank(path, [urls[1]!])).rejects.toThrow('Checksum')
  } finally {
    hosts.forEach((h) => h.stop(true))
    await rm(path, { force: true })
  }
})
test('a reply without a ranking is not blamed on the reference bank', () => {
  const r = {
    model: { id: 'claude/claude-opus-5' },
    mode: 'fingerprint',
    tasks: [
      { kind: 'fingerprint', status: 'done', route: 'confirmed', text: '1 2 3', expected: 3, count: 3 },
    ],
  } as unknown as Report
  score(r, {
    analyze: () => ({
      results: [],
      prediction: '',
      used_outputs: 1,
      decision: 'not_model',
      probability: null,
    }),
  } as unknown as Detector)
  expect(r.rank!.known).toBeUndefined()
  expect(verdict(r)).toMatchObject({ kind: 'unsure', why: '数字不像模型写的' })
})

test('manual checks can pin an off account without enabling it, including a retry', async () => {
  const seen: string[] = []
  const off = list[2]
  const target = { ...targets[2], allowDisabled: true }
  const e = new Engine(
    ':memory:',
    async () => [off],
    async (_, t, pin) => {
      seen.push(pin)
      if (seen.length === 1) throw Error('HTTP 429')
      t.text = correct(t)
    },
  )
  expect(modelsOf(off, [off], defaults.choice)).toEqual(off.models)
  await expect(e.start({ ...input, targets: [targets[2]] })).rejects.toThrow('停用')
  await expect(e.start({ ...input, targets: [{ ...target, model: 'demo/gone' }] })).rejects.toThrow('变更')
  await e.start({ ...input, targets: [target] })
  await wait(e)
  const [r] = e.snapshot().history!
  expect(r.account).toBe(off.id)
  expect(verdict(r).kind).toBe('fail')
  await e.retry(r.id)
  await wait(e)
  expect(seen).toEqual([off.pin, off.pin])
  expect(verdict(e.snapshot().history![0]).kind).toBe('ok')
  expect(off.enabled).toBeFalse()
  e.close()
})

test('a mixed manual batch can include an off account while legacy schedules stay enabled-only', async () => {
  const seen: string[] = []
  const e = new Engine(
    ':memory:',
    async () => list,
    async (_, t, pin) => {
      seen.push(pin)
      t.text = correct(t)
    },
  )
  await e.start({ ...input, targets: [targets[0], { ...targets[2], allowDisabled: true }] })
  await wait(e)
  expect(seen).toEqual([list[0].pin, list[2].pin])
  e.configure(schedule({ accounts: [list[2].id] }), 0)
  await e.tick(12 * hour)
  await wait(e)
  expect(e.snapshot().issue).toContain('计划中的账号或模型均不可用')
  expect(seen).toHaveLength(2)
  e.close()
})

test('an applied schedule pins all three selected accounts, including the off account, after restart', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'jlm-schedule-')), 'plan.sqlite')
  const selected = targets.map((t, index) => ({ ...t, allowDisabled: !list[index].enabled }))
  const first = new Engine(path, async () => list)
  first.configure(schedule({ hours: 6, mode: 'both', accounts: [list[0].id, list[1].id] }), 0)
  const previous = first.snapshot()
  expect(schedulePlan(list, previous.settings).targets).toHaveLength(2)
  first.configure(schedule({ hours: 6, mode: 'both', targets: selected }), hour)
  expect(first.snapshot().next).toBe(6 * hour)
  first.close()

  const seen: string[] = []
  const e = new Engine(path, async () => list, async (_, t, pin) => {
    seen.push(pin)
    t.text = t.kind === 'ability' ? correct(t) : '1'
  })
  ;(e as unknown as { detector: unknown }).detector = bank()
  const settings = e.snapshot().settings
  expect(settings.auto.accounts).toEqual(list.map((a) => a.id))
  expect(schedulePlan(list, settings)).toEqual({ targets: selected, skipped: 0 })
  expect(settings.auto.targets!.length * calls(settings.auto.mode)[1] * 24 / settings.auto.hours).toBe(48)
  await e.tick(6 * hour)
  await wait(e)
  for (const a of list) expect(seen.filter((pin) => pin === a.pin)).toHaveLength(4)
  expect(e.snapshot().history!.every((r) => r.auto)).toBeTrue()
  expect(e.snapshot().next).toBe(12 * hour)
  expect(list[2].enabled).toBeFalse()
  e.close()
  await rm(path, { force: true })
})

test('fixed schedules preserve specific account/model pairs even if the group changes', () => {
  const other = { ...list[0].models[0], id: 'demo/n' }
  const accounts = list.map((a) => ({ ...a, models: [...a.models, other] }))
  const fixed = parseSettings(schedule({ targets: [targets[0], { ...targets[1], model: other.id }] }))
  fixed.choice = { own: {}, group: { demo: ['demo/m', 'demo/n'] } }
  const planned = schedulePlan(accounts, fixed)
  expect(planned.targets.map((t) => t.model)).toEqual(['demo/m', 'demo/n'])
  expect(schedulePlan(list, fixed)).toEqual({ targets: planned.targets.slice(0, 1), skipped: 1 })
  expect(schedulePlan(accounts.map((a) => ({ ...a, enabled: false })), fixed).targets).toHaveLength(0)
  expect(schedulePlan(accounts, schedule({})).targets).toHaveLength(2)
  const two = parseSettings(schedule({ targets: [targets[0], { ...targets[0], model: other.id }] }))
  expect(two.auto.accounts).toHaveLength(1)
  expect(schedulePlan(accounts, two).targets).toHaveLength(2)
})

test('unavailable, empty and malformed selections never expand to the full directory', async () => {
  const { engine } = rig(() => '1')
  for (const bad of [[], [targets[0], targets[0]], [{ ...targets[2], allowDisabled: 'true' }], [null]]) {
    expect(() => parseSettings({ ...defaults, auto: { ...defaults.auto, targets: bad } })).toThrow('设置')
  }
  engine.configure(schedule({ targets: [targets[2], { account: 'removed', model: 'demo/m' }] }), 0)
  await engine.tick(12 * hour)
  expect(engine.snapshot().history).toHaveLength(0)
  expect(engine.snapshot().issue).toContain('不可用')
  engine.close()
})


test('stop during directory lookup prevents dispatch and permits another start', async () => {
  let sent = 0
  const e = new Engine(':memory:', async () => list, async (_, t) => { sent++; t.text = correct(t) })
  const start = e.start(input)
  e.cancel()
  await start
  await wait(e)
  expect(sent).toBe(0)
  expect(e.snapshot().history).toHaveLength(0)
  await e.start(input)
  await wait(e)
  expect(sent).toBe(2)
  e.close()
})

test('edits while resolving the directory cannot send or reschedule a stale check', async () => {
  for (const edit of [defaults, schedule({ hours: 24 }), schedule({ accounts: [list[1].id] })]) {
    const { engine } = rig(() => '1')
    engine.configure(schedule({ hours: 6, accounts: [list[0].id] }), 0)
    const scheduled = engine.tick(6 * hour)
    engine.configure(edit, 6 * hour)
    const next = engine.snapshot().next
    await scheduled
    await wait(engine)
    expect(engine.snapshot().history).toHaveLength(0)
    expect(engine.snapshot().next).toBe(next)
    engine.close()
  }
})

test('an economy retry only sends the failed sample even if its new ranking differs', async () => {
  let calls = 0
  const { engine } = rig(() => {
    if (++calls === 1) throw Error('failed')
    return '9'
  })
  await engine.start(lite)
  await wait(engine)
  const [before] = engine.snapshot().history!
  expect(before.tasks.map((t) => t.status)).toEqual(['error', 'done'])
  await engine.retry(before.id)
  await wait(engine)
  const [after] = engine.snapshot().history!
  expect(calls).toBe(2)
  expect(after.attempts).toBe(3)
  expect(after.tasks[1]).toEqual(before.tasks[1])
  expect(verdict(after).kind).toBe('unsure')
  engine.close()
})

test('summary distinguishes failures, inconclusive, untested, quiz only and mixed results', () => {
  const row = (kind: string) => ({ kind, label: 'x', why: '' }) as ReturnType<typeof verdict>
  expect(summaryOf([row('fail')]).kind).toBe('fail')
  expect(summaryOf([row('unsure'), row('ok')]).kind).toBe('unsure')
  expect(summaryOf([row('ok'), undefined]).kind).not.toBe('ok')
  expect(summaryOf([{ ...row('ok'), why: '没有比对指纹' }]).label).toContain('答题')
  expect(summaryOf([row('drop'), row('fail')]).kind).toBe('drop')
  expect(summaryOf([undefined]).label).toBe('')
})
test('two explicit years must match, with the bank MMDD shorthand still supported', () => {
  expect(sameModel('demo/a-2025-12-14','a-20261214')).toBeFalse()
  expect(sameModel('demo/a-2026-12-14','a-20261214')).toBeTrue()
  expect(sameModel('demo/a-2026-12-14','a-1214')).toBeTrue()
  expect(sameModel('demo/a-2026-12-14','a-1215')).toBeFalse()
  expect(sameModel('demo/a-2026-02-30','a')).toBeFalse()
})


test('exact, unique usage records identify a pin and ambiguous replies remain unknown', async () => {
  const evidence = { route: '123', response: 'resp1', pin: list[0].pin, directory: list }
  const ok = { route_id: 123, response_id: 'resp1', provider: 'demo', providerAccount: 'one@example.com', status: 200 }
  const data = { rows: [ok], total: 1 }
  expect(usageRoute(data, evidence)).toBe('confirmed')
  expect(usageRoute(data, { ...evidence, pin: list[1].pin })).toBe('mismatch')
  expect(usageRoute(data, { ...evidence, response: 'different' })).toBe('unknown')
  expect(usageRoute(data, { ...evidence, route: '321' })).toBe('unknown')
  expect(usageRoute(data, { ...evidence, directory: [list[0], list[0]] })).toBe('unknown')
  expect(usageRoute({ rows: [ok, ok], total: 2 }, evidence)).toBe('unknown')
  expect(usageRoute({ ...data, total: 9 }, evidence)).toBe('unknown')
  expect(usageRoute({ rows: [{ ...ok, status: 500 }], total: 1 }, evidence)).toBe('unknown')
  let reads = 0
  const send = (async () => Response.json(++reads === 1 ? { rows: [], total: 0 } : data)) as unknown as typeof fetch
  expect(await verifyUsage(evidence, new AbortController().signal, send)).toBe('confirmed')
  expect(reads).toBe(2)
  expect(await verifyUsage({ ...evidence, route: '0&x' }, new AbortController().signal, send)).toBe('unknown')
  expect(reads).toBe(2)
  expect(JSON.stringify(publicAccount(list[0]))).not.toContain('usageNames')
})

test('a pinned sample checks its route after streaming without replaying the POST', async () => {
  for (const result of ['confirmed', 'mismatch', 'unknown'] as const) {
    const calls: string[] = []
    const send = (async (url: string, init: RequestInit) => {
      calls.push(init.method || 'GET')
      if (url.includes('/usage/')) {
        if (result === 'unknown') return new Response('', { status: 404 })
        return Response.json({ total: 1, rows: [{
          route_id: 456, status: 200, provider: 'demo', response_id: 'r',
          providerAccount: result === 'confirmed' ? 'one@example.com' : 'two@example.com',
        }] })
      }
      return new Response('data: {"type":"response.completed","response":{"id":"r","model":"demo/m"}}\n\n', {
        headers: { 'content-type': 'text/event-stream', 'x-magpie-route': '456' },
      })
    }) as unknown as typeof fetch
    const t: Task = { ...task(), kind: 'ability' }
    const run = sample(report, t, list[0].pin, new AbortController().signal, { send, directory: list })
    if (result === 'mismatch') await expect(run).rejects.toThrow('账号不匹配')
    else await run
    expect(t.route).toBe(result)
    expect(calls).toEqual(['POST', 'GET'])
    expect(JSON.stringify(t)).not.toContain('one@example.com')
  }
})

test('turning off an active schedule stops its queued work but a manual batch remains independent', async () => {
  let sent = 0
  const e = new Engine(':memory:', async () => list, async (_, t, __, signal) => {
    sent++
    if (!signal.aborted) await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
    signal.throwIfAborted()
  })
  ;(e as unknown as { detector: unknown }).detector = bank()
  e.configure(schedule({ hours: 6, mode: 'both', accounts: [list[0].id] }), 0)
  await e.tick(6 * hour)
  expect(sent).toBe(3)
  e.configure(defaults)
  await wait(e)
  expect(sent).toBe(3)
  expect(e.snapshot().next).toBeUndefined()
  expect(e.snapshot().active[0].tasks.every((t) => t.status === 'cancelled')).toBeTrue()
  await e.start(input)
  e.configure(schedule({ hours: 6 }))
  e.configure(defaults)
  expect(e.busy).toBeTrue()
  e.cancel()
  await wait(e)
  e.close()
})

test('a cancelled bank transfer does not start another network request', async () => {
  const signal = AbortSignal.abort()
  let calls = 0
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => {
    calls++
    return new Response('', { status: 503 })
  } })
  try {
    await expect(fetchBank('unused', [String(server.url)], signal)).rejects.toThrow()
    expect(calls).toBe(0)
  } finally { server.stop(true) }
})

test('bank checks skip unchanged downloads, repair corrupt data and reject stale mirrors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jlm-update-'))
  const path = join(dir, 'bank.bin')
  const fresh = path + '.new'
  let stamp = '2026-12-27T08:00:00Z'
  const current = { path, builtAt: stamp }
  const input = Buffer.from('detector fixture')
  const packed = await Bun.zstdCompress(input)
  const sha256 = new Bun.CryptoHasher('sha256').update(input).digest('hex')
  let chunks = 0
  const host = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const route = new URL(req.url).pathname
      if (route === '/broken/bundle.json') return new Response('<html>')
      if (route.endsWith('/bundle.json'))
        return Response.json({ built_at: stamp, files: { 'shared_detector.bin': { parts: ['a'], sha256 } } })
      chunks++
      return new Response(new Uint8Array(packed))
    },
  })
  try {
    const urls = [String(host.url)]
    expect(await fetchBank(path, urls)).toBe('updated')
    const original = await Bun.file(path).arrayBuffer()
    expect(await fetchBank(fresh, [urls[0] + 'broken/', ...urls], undefined, current)).toBe('current')
    expect(chunks).toBe(1)
    expect(await Bun.file(fresh).exists()).toBe(false)
    stamp = '2026-12-26T08:00:00Z'
    await expect(fetchBank(fresh, urls, undefined, current)).rejects.toThrow('Stale')
    expect(chunks).toBe(1)
    expect(await Bun.file(path).arrayBuffer()).toEqual(original)
    stamp = '2026-12-27T09:00:00Z'
    expect(await fetchBank(fresh, urls, undefined, current)).toBe('updated')
    expect(chunks).toBe(2)
    stamp = current.builtAt
    const corrupted = new Uint8Array(original.slice(0))
    corrupted[corrupted.length - 1] = 0
    await Bun.write(path, corrupted)
    expect(await fetchBank(fresh, urls, undefined, current)).toBe('updated')
    expect(await Bun.file(fresh).arrayBuffer()).toEqual(original)
    expect(chunks).toBe(3)
  } finally {
    host.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
})

const ownQuiz = {
  manual: ['candy', 'q_example'],
  scheduled: ['code'],
  custom: [{ key: 'q_example', name: '星期推算', prompt: '周二的下一天是？只写星期几。', answer: '星期三' }],
}

test('candy minimum holds even with adaptive choice of shape', () => {
  // At most 20 draws: an adversary gives watermelon, then apple, then peach
  // within each shape. No split can make either pair, even if the next choice
  // of shape depends on what has been drawn.
  const minimum = +candy.answer
  expect(minimum).toBe(21)
  for (let round = 0; round < minimum; round++) {
    const star = minimum - 1 - round
    if (star > 17 || round > 24) continue
    expect((round > 8 && star > 11) || (round > 15 && star > 4)).toBeFalse()
  }
  // For 9 rounds and 12 stars every feasible allocation makes a pair.
  for (let a = 0; a <= 7; a++) for (let p = 0; p <= 9; p++) {
    if (9 - a - p < 0 || 9 - a - p > 8) continue
    for (let x = 0; x <= 7; x++) for (let y = 0; y <= 6; y++) {
      if (minimum - 9 - x - y < 0 || minimum - 9 - x - y > 4) continue
      expect(a * y + p * x).toBeGreaterThan(0)
    }
  }
  expect(grade([candy], '{"candy":21}')[0].pass).toBeTrue()
  expect(grade([candy], '{"candy":20}')[0].pass).toBeFalse()
})

test('invalid quiz selections and duplicate or blank custom items never expand a run', () => {
  for (const patch of [
    { manual: [] }, { scheduled: ['lost'] }, { manual: ['code', 'code'] },
    { custom: [] }, { custom: [ownQuiz.custom[0], ownQuiz.custom[0]] },
    ...[{ answer: ' ' }, { name: '摸糖问题' }, { key: 'candy' }, { prompt: 'x'.repeat(2001) }]
      .map((bad) => ({ custom: [{ ...ownQuiz.custom[0], ...bad }] })),
  ]) expect(() => parseQuiz({ ...ownQuiz, ...patch })).toThrow()
  expect(selectedQuiz(initialQuiz, true)).toHaveLength(4)
  expect(selectedQuiz(initialQuiz, false)).toHaveLength(5)
  expect(grade([{ ...candy, answer: '未作答' }], '{}')[0].pass).toBeFalse()
})

test('manual and scheduled quizzes persist independently and only selected prompts reach the model', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'jlm-quiz-')), 'runs.sqlite')
  const first = new Engine(path, async () => list)
  first.configure({ ...schedule({ mode: 'ability', hours: 0.5 }), quiz: ownQuiz }, 0)
  first.close()
  const prompts: string[] = []
  const engine = new Engine(path, async () => list, async (_, task) => {
    prompts.push(task.prompt)
    task.text = correct(task)
  })
  expect(engine.snapshot().settings.quiz).toEqual(ownQuiz)
  await engine.tick(hour / 2 - 1)
  expect(prompts).toHaveLength(0)
  await engine.start(input)
  await wait(engine)
  expect(prompts).toHaveLength(2)
  expect(prompts[0]).toBe(prompts[1])
  expect(prompts[0]).toContain('五角星')
  expect(prompts[0]).toContain('周二')
  expect(prompts[0]).not.toContain('星期三')
  expect(prompts[0]).not.toContain('JavaScript')
  const manual = engine.snapshot().history!
  expect(manual[0].batch).toBe(manual[1].batch)
  expect(manual[0].tasks[0].grades?.map((g) => g.pass)).toEqual([true, true])
  await engine.tick(hour / 2)
  await wait(engine)
  expect(engine.snapshot().next).toBe(hour)
  expect(prompts).toHaveLength(4)
  expect(prompts[2]).toContain('JavaScript')
  expect(prompts[2]).not.toContain('五角星')
  expect(prompts[2]).not.toContain('周二')
  expect(engine.snapshot().active[0].batch).not.toBe(manual[0].batch)
  engine.configure({ ...schedule({ mode: 'ability', hours: 1 }), quiz: ownQuiz }, hour)
  expect(engine.snapshot().next).toBe(2 * hour)
  await engine.tick(2 * hour)
  await wait(engine)
  expect(engine.snapshot().next).toBe(3 * hour)
  expect(prompts).toHaveLength(6)
  engine.close()
})

test('retry keeps the saved custom prompt and answer after deletion', async () => {
  let attempt = 0
  const engine = new Engine(':memory:', async () => list, async (_, t) => {
    if (!attempt++) throw Error('failed')
    t.text = '{"custom1":"星期三"}'
  })
  engine.configure({ ...defaults, quiz: { ...ownQuiz, manual: ['q_example'] } })
  await engine.start({ ...input, targets: [targets[0]] })
  await wait(engine)
  const [report] = engine.snapshot().history!
  engine.configure({ ...defaults, quiz: initialQuiz })
  await engine.retry(report.id)
  await wait(engine)
  const task = engine.snapshot().active[0].tasks[0]
  expect(task.prompt).toContain('周二')
  expect(task.grades?.[0].pass).toBeTrue()
  engine.close()
})

test('scheduled fingerprint-only checks send no quiz and keep the three-sample budget', async () => {
  const { engine } = rig(() => '1')
  engine.configure({ ...schedule({ mode: 'fingerprint', hours: 1 }), quiz: ownQuiz }, 0)
  await engine.tick(hour)
  await wait(engine)
  const [report] = engine.snapshot().history!
  expect(report.tasks).toHaveLength(3)
  expect(report.tasks.every((t) => t.kind === 'fingerprint')).toBeTrue()
  engine.close()
})
