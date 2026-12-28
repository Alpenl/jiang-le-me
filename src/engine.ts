import { Database } from 'bun:sqlite'
import { generateChallenges, loadDetector, type Detector } from 'lmfpd-sdk'
import type { Report, Task, Mode, Snapshot, Target } from './schema'
import { accounts, type Entry } from './catalog'
import { grade, questions, questionPrompt } from './quiz'
import { sample } from './stream'

export function score(report: Report, detector: Detector) {
  const fp = report.tasks.filter((t) => t.kind === 'fingerprint')
  if (!fp.some((t) => t.status === 'done')) return
  const result = detector.analyze(
    fp.map((t) => ({ text: t.status === 'done' ? t.text : '', expected_count: t.expected })),
  )
  const normalize = (id: string) => id.split('/').pop()!.trim().toLowerCase()
  const known = result.results.some((x) => normalize(x.model) === normalize(report.model.id))
  const probability =
    result.probability_status === 'reference_calibrated' && result.used_outputs === 3
      ? result.probability
      : null
  const comparable = known && result.decision === 'scored' && probability !== null && probability >= 0.8
  report.rank = {
    used: result.used_outputs,
    decision: result.decision,
    top: result.prediction || '',
    probability,
    candidates: result.results.slice(0, 5).map((r) => ({ name: r.model, score: r.score })),
    status:
      result.decision === 'partial'
        ? 'partial'
        : !comparable
          ? 'unknown'
          : normalize(result.prediction) === normalize(report.model.id)
            ? 'match'
            : 'different',
  }
}

export function reset(t: Task): Task {
  return {
    kind: t.kind,
    prompt: t.prompt,
    questions: t.questions,
    expected: t.expected,
    status: 'queued',
    text: '',
    count: 0,
  }
}
function plan(mode: Mode): Task[] {
  const tasks: Task[] = []
  if (mode !== 'ability')
    for (const c of generateChallenges(3))
      tasks.push({
        kind: 'fingerprint',
        prompt: c.prompt,
        expected: c.expected_count,
        text: '',
        count: 0,
        status: 'queued',
      })
  if (mode !== 'fingerprint') {
    const q = questions()
    tasks.push({
      kind: 'ability',
      prompt: questionPrompt(q),
      questions: q,
      expected: q.length,
      text: '',
      count: 0,
      status: 'queued',
    })
  }
  return tasks
}

export class Engine {
  private db: Database
  private detector?: Detector
  private controller?: AbortController
  private current: Report[] = []
  private issue?: string
  private preparing = false
  get busy() {
    return this.preparing || !!this.controller
  }
  constructor(
    path: string,
    private directory = accounts,
    private request = sample,
  ) {
    this.db = new Database(path, { create: true })
    this.db.run('CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, stamp INTEGER, body TEXT)')
  }
  async load(download = false) {
    if (this.detector) return
    try {
      this.detector = await loadDetector(download ? {} : { source: [], ttl: Infinity })
    } catch {
      if (download) throw Error('参考库下载失败，请检查网络后重试')
    }
  }
  snapshot(): Snapshot {
    const rows = this.db.query('SELECT body FROM runs ORDER BY stamp DESC LIMIT 60').all() as {
      body: string
    }[]
    return {
      busy: this.busy,
      active: this.current,
      history: rows.map((r) => JSON.parse(r.body)),
      bank: this.detector?.builtAt || '',
      issue: this.issue,
    }
  }
  async start(input: {
    targets: Target[]
    mode: Mode
    timeout: number
    effort: string
    retry?: { id: string; index: number }
  }) {
    if (this.busy) throw Error('已有任务进行中')
    this.preparing = true
    try {
      const list = await this.directory()
      const jobs: { report: Report; entry: Entry }[] = []
      if (input.retry) {
        const { id, index } = input.retry
        const row = this.db.query('SELECT body FROM runs WHERE id=?').get(id) as { body: string } | null
        if (!row) throw Error('找不到这次检测')
        const old: Report = JSON.parse(row.body)
        const entry = list.find(
          (a) => a.id === old.account && a.enabled && a.models.some((m) => m.id === old.model.id),
        )
        if (!entry) throw Error('原账号或模型不可用')
        if (!Number.isInteger(index) || !['error', 'cancelled'].includes(old.tasks[index]?.status))
          throw Error('只能补测失败的样本')
        if (old.bank && old.bank !== this.detector?.builtAt) throw Error('参考库已变化，请重新检测')
        old.tasks[index] = reset(old.tasks[index])
        old.ended = undefined
        jobs.push({ report: old, entry })
      } else {
        const { targets, mode, timeout, effort } = input
        if (
          !['both', 'fingerprint', 'ability'].includes(mode) ||
          !Array.isArray(targets) ||
          !targets.length ||
          targets.length > 50 ||
          new Set(targets.map((t) => t.account)).size !== targets.length
        )
          throw Error('请选择 1 至 50 个不同账号')
        if (!Number.isInteger(timeout) || timeout < 10 || timeout > 600)
          throw Error('超时范围为 10 至 600 秒')
        if (mode !== 'ability' && !this.detector) throw Error('请先下载指纹参考库')
        const tasks = plan(mode)
        for (const t of targets) {
          const entry = list.find((a) => a.enabled && a.id === t.account)
          const model = entry?.models.find((m) => m.id === t.model)
          if (!entry || !model) throw Error('账号或模型已变更，请刷新')
          if (typeof effort !== 'string' || (effort && !model.efforts.includes(effort)))
            throw Error('所选模型不支持该推理档位')
          jobs.push({
            entry,
            report: {
              id: crypto.randomUUID(),
              account: entry.id,
              name: entry.name,
              provider: entry.provider,
              model,
              mode,
              effort,
              timeout,
              started: Date.now(),
              attempts: 0,
              bank: mode === 'ability' ? undefined : this.detector?.builtAt,
              tasks: structuredClone(tasks),
            },
          })
        }
      }
      this.current = jobs.map((j) => j.report)
      this.issue = undefined
      this.controller = new AbortController()
      void this.execute(jobs, this.controller.signal)
        .catch(() => {
          this.issue = '本机历史保存失败，请检查存储权限'
        })
        .finally(() => {
          this.controller = undefined
        })
    } finally {
      this.preparing = false
    }
  }
  private async execute(jobs: { report: Report; entry: Entry }[], signal: AbortSignal) {
    for (const { entry, report: r } of jobs) {
      const pending = r.tasks.filter((t) => t.status === 'queued')
      if (!r.attempts) r.started = Date.now()
      const round = AbortSignal.any([signal, AbortSignal.timeout(Math.max(240, r.timeout + 90) * 1000)])
      const work = async (t: Task) => {
        if (round.aborted) {
          t.status = signal.aborted ? 'cancelled' : 'error'
          t.error = signal.aborted ? '已取消' : '整轮超时'
          return
        }
        try {
          r.attempts++
          await this.request(r, t, entry.pin, round)
          if (t.questions) t.grades = grade(t.questions, t.text)
          t.status = 'done'
        } catch (e) {
          t.status = signal.aborted ? 'cancelled' : 'error'
          t.error = signal.aborted
            ? '已取消'
            : round.aborted
              ? '整轮超时'
              : e instanceof Error
                ? e.message.slice(0, 140)
                : '请求失败'
        }
        if (t.kind === 'fingerprint' && t.status === 'done' && this.detector) {
          try {
            score(r, this.detector)
            r.scoreError = undefined
          } catch {
            r.scoreError = '参考库评分失败'
          }
        }
      }
      // At most three requests in flight. Never move a sample to a different account.
      const worker = async () => {
        while (pending.length) await work(pending.shift()!)
      }
      await Promise.all([worker(), worker(), worker()])
      r.ended = Date.now()
      if (r.attempts) {
        this.db.query('INSERT OR REPLACE INTO runs VALUES(?,?,?)').run(r.id, r.ended, JSON.stringify(r))
        this.db.run(
          'DELETE FROM runs WHERE id IN (SELECT id FROM runs ORDER BY stamp DESC LIMIT -1 OFFSET 60)',
        )
      }
    }
  }
  cancel() {
    this.controller?.abort()
  }
  close() {
    this.cancel()
    this.db.close()
  }
}
