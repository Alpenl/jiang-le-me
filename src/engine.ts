import { Database } from 'bun:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rename, rm } from 'node:fs/promises'
import { generateChallenges, loadDetector, type Detector } from 'lmfpd-sdk'
import {
  defaults,
  intervals,
  type QuizSet,
  modelsOf,
  MOST,
  PARALLEL,
  sameModel,
  schedulePlan,
  verdict,
  type Mode,
  type Report,
  type Settings,
  type Snapshot,
  type Target,
  type Task,
} from './schema'
import { accounts, type Entry } from './catalog'
import { grade, initialQuiz, parseQuiz, selectedQuiz, questionPrompt } from './quiz'
import { sample } from './stream'
import { notify } from './notify'
import { fetchBank } from './bank'

type Job = { report: Report; entry: Entry; directory: Entry[]; spare: Task[] }
export type Start = { targets: Target[]; mode: Mode; timeout: number; effort: string; parallel: number }
const SHOWN = 8,
  KEPT = 60,
  LIMIT = 200,
  RETRY = 10 * 60_000

export function score(report: Report, detector: Detector) {
  const fp = report.tasks.filter((t) => t.kind === 'fingerprint')
  if (!fp.some((t) => t.status === 'done')) return
  const result = detector.analyze(
    fp.map((t) => ({ text: t.status === 'done' ? t.text : '', expected_count: t.expected })),
  )
  const declared = (name: string) => sameModel(name, report.model.id)
  // Without a ranking there is no telling whether the bank holds the model.
  const known = result.results.length
    ? result.results.some((x) => declared(x.model))
    : undefined
  const top = result.prediction || ''
  const same = declared(top)
  // The bank can hold several releases of one model, which share its probability between them.
  const probability =
    result.probability_status === 'reference_calibrated' && result.used_outputs === 3
      ? Math.min(
          1,
          result.results
            .filter((x) => (same ? declared(x.model) : sameModel(x.model, top) && !declared(x.model)))
            .reduce((sum, x) => sum + (x.probability ?? 0), 0),
        )
      : null
  const comparable = known && result.decision === 'scored' && probability !== null && probability >= 0.8
  const quick = report.mode === 'lite' && fp.length === 1 && known && same
  // The declared model stays visible even when it ranks below the first few.
  const shown = result.results.filter((r, i) => i < 3 || declared(r.model))
  report.rank = {
    used: result.used_outputs,
    decision: result.decision,
    top,
    known,
    probability,
    candidates: shown.map((r) => ({
      name: r.model,
      score: r.score,
      probability: probability === null ? null : r.probability,
      family: r.family,
    })),
    status: quick
      ? 'quick'
      : result.decision === 'partial'
        ? 'partial'
        : !comparable
          ? 'unknown'
          : same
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
const fingerprints = (n: number): Task[] =>
  generateChallenges(n).map((c) => ({
    kind: 'fingerprint',
    prompt: c.prompt,
    expected: c.expected_count,
    text: '',
    count: 0,
    status: 'queued',
  }))
/** `spare` holds the two samples an economy run only sends when the first one does not settle it. */
function plan(mode: Mode, set: QuizSet, auto: boolean): { tasks: Task[]; spare: Task[] } {
  const prints = mode === 'ability' ? [] : fingerprints(3)
  const spare = mode === 'lite' ? prints.splice(1) : []
  if (mode === 'fingerprint') return { tasks: prints, spare }
  const q = selectedQuiz(set, auto)
  const quiz: Task = {
    kind: 'ability',
    prompt: questionPrompt(q),
    questions: q,
    expected: q.length,
    text: '',
    count: 0,
    status: 'queued',
  }
  return { tasks: [...prints, quiz], spare }
}

export function parseSettings(value: any): Settings {
  const bad = () => Error('设置内容无效')
  const map = (v: any): Record<string, string[]> => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad()
    // Earlier releases stored one model name instead of a list.
    const rows = Object.entries(v).map(([k, x]) => [k, typeof x === 'string' ? [x] : x] as const)
    if (
      rows.length > 500 ||
      rows.some(([, x]) => !Array.isArray(x) || x.length > LIMIT || x.some((id) => typeof id !== 'string'))
    )
      throw bad()
    return Object.fromEntries(rows) as Record<string, string[]>
  }
  const a = value?.auto
  if (
    typeof a?.on !== 'boolean' ||
    typeof a.notify !== 'boolean' ||
    !intervals.includes(a.hours) ||
    !['lite', 'both', 'ability', 'fingerprint'].includes(a.mode) ||
    !Array.isArray(a.accounts) ||
    a.accounts.length > LIMIT ||
    a.accounts.some((x: unknown) => typeof x !== 'string')
  )
    throw bad()
  const auto: Settings['auto'] = {
    on: a.on, hours: a.hours, accounts: [...new Set<string>(a.accounts)], mode: a.mode, notify: a.notify,
  }
  if (a.targets !== undefined) {
    if (!Array.isArray(a.targets) || !a.targets.length || a.targets.length > LIMIT) throw bad()
    const seen = new Set<string>()
    const targets: Target[] = a.targets.map((t: Target) => {
      if (!t || typeof t.account !== 'string' || !t.account || typeof t.model !== 'string' || !t.model ||
        (t.allowDisabled !== undefined && typeof t.allowDisabled !== 'boolean')) throw bad()
      const id = JSON.stringify([t.account, t.model])
      if (seen.has(id)) throw bad()
      seen.add(id)
      return { account: t.account, model: t.model, allowDisabled: t.allowDisabled === true }
    })
    auto.targets = targets
    // Keep a compatible, bounded account list for older clients.
    auto.accounts = [...new Set(targets.map((t) => t.account))]
  }
  return {
    auto,
    choice: { group: map(value.choice?.group), own: map(value.choice?.own) },
    ...(value.quiz === undefined ? {} : { quiz: parseQuiz(value.quiz) }),
  }
}

export class Engine {
  private db: Database
  private detector?: Detector
  private controller?: AbortController
  private current: Report[] = []
  private issue?: string
  private autoIssue?: string
  private download?: AbortController
  private automatic = false
  private planRevision = 0
  private settings: Settings
  private next?: number
  private epoch = crypto.randomUUID()
  private saved = 0
  get busy() {
    return !!this.download || !!this.controller
  }
  constructor(
    path: string,
    private directory = accounts,
    private request = sample,
    private alert = notify,
    private cache?: string,
  ) {
    this.db = new Database(path, { create: true })
    this.db.run('CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, stamp INTEGER, body TEXT)')
    this.db.run('CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT)')
    const row = this.db.query('SELECT body FROM settings').get() as { body: string } | null
    const stored = row && JSON.parse(row.body)
    this.settings = stored ? parseSettings(stored) : structuredClone(defaults)
    this.next = stored?.next
  }
  /** Loads the cached reference bank. `download` also fetches it when there is no cache. */
  async load(download = false) {
    if (this.detector) return
    for (const cache of [this.cache, undefined]) {
      try {
        this.detector ??= await loadDetector({ cache, source: [], ttl: Infinity })
      } catch {}
    }
    if (!this.detector && download) await this.update()
  }
  /** Downloads into a separate file first, so a failed update keeps the bank in use. */
  async update() {
    if (this.busy) throw Error('检测进行中，请稍后再更新参考库')
    const download = (this.download = new AbortController())
    const fresh = (this.cache ?? join(tmpdir(), crypto.randomUUID())) + '.new'
    try {
      const current = this.cache && this.detector
        ? { path: this.cache, builtAt: this.detector.builtAt }
        : undefined
      const result = await fetchBank(fresh, undefined, download.signal, current)
      download.signal.throwIfAborted()
      if (result === 'current') return result
      const detector = await loadDetector({ cache: fresh, source: [], ttl: Infinity })
      download.signal.throwIfAborted()
      if (this.cache) await rename(fresh, this.cache)
      this.detector = detector
      return result
    } catch {
      if (download.signal.aborted) throw Error('已停止下载')
      throw Error(this.detector ? '参考库更新失败，继续使用现有版本' : '参考库下载失败，请检查网络后重试')
    } finally {
      await rm(fresh, { force: true })
      this.download = undefined
    }
  }
  private recent(account?: string, model?: string): Report[] {
    const rows = this.db
      .query(
        `SELECT body FROM (
           SELECT body, stamp, row_number() OVER (
             PARTITION BY json_extract(body,'$.account'), json_extract(body,'$.model.id') ORDER BY stamp DESC
           ) AS n FROM runs
           WHERE ?1 IS NULL OR (json_extract(body,'$.account')=?1 AND json_extract(body,'$.model.id')=?2)
         ) WHERE n<=${SHOWN} ORDER BY stamp DESC`,
      )
      .all(account ?? null, model ?? null) as { body: string }[]
    return rows.map((row) => {
      const r: Report = JSON.parse(row.body)
      // Earlier releases took a dated name of the declared model for another model.
      if (r.rank?.status === 'different' && sameModel(r.rank.top, r.model.id)) r.rank.status = 'match'
      if (r.rank && ['match', 'quick'].includes(r.rank.status) && !sameModel(r.rank.top, r.model.id))
        r.rank.status = 'unknown'
      return r
    })
  }
  snapshot(rev?: string | null): Snapshot {
    const now = this.epoch + ':' + this.saved
    return {
      busy: this.busy,
      active: this.current,
      rev: now,
      history: rev === now ? undefined : this.recent(),
      bank: this.detector?.builtAt || '',
      settings: this.settings,
      next: this.settings.auto.on ? this.next : undefined,
      issue: this.issue || (this.settings.auto.on ? this.autoIssue : undefined),
    }
  }
  configure(value: unknown, now = Date.now()) {
    const next = parseSettings(value)
    const old = this.settings.auto
    if (!next.auto.on) this.next = undefined
    else if (!old.on || old.hours !== next.auto.hours || !this.next)
      this.next = now + next.auto.hours * 3_600_000
    // Notification preferences do not change dispatch. Fixed plans ignore manual model changes.
    const scope = (s: Settings) => JSON.stringify([
      s.auto.on, s.auto.hours, s.auto.mode, s.auto.targets ?? [s.auto.accounts, s.choice],
      s.auto.mode === 'fingerprint' ? null : (s.quiz ?? initialQuiz).scheduled.map(
        (key) => s.quiz?.custom.find((q) => q.key === key) ?? key,
      ),
    ])
    if (scope(next) !== scope(this.settings)) {
      this.planRevision++
      if (this.automatic) this.cancel()
      this.autoIssue = undefined
    }
    this.settings = next
    this.persist()
  }
  private persist() {
    this.db
      .query('INSERT OR REPLACE INTO settings VALUES(1,?)')
      .run(JSON.stringify({ ...this.settings, next: this.next }))
  }
  /** Runs the scheduled check when it is due. A time missed while Magpie was closed runs once on return. */
  async tick(now = Date.now()) {
    const revision = this.planRevision
    const { auto, choice } = this.settings
    if (!auto.on || !this.next || now < this.next || this.busy) return
    try {
      await this.begin((list) => {
        const { targets } = schedulePlan(list, { auto, choice })
        if (!targets.length) throw Error('计划中的账号或模型均不可用，请检查检测范围')
        return this.jobs(
          { targets, mode: auto.mode, timeout: 120, effort: '', parallel: PARALLEL },
          list,
          true,
        )
      }, PARALLEL, true)
      if (revision !== this.planRevision) return
      this.next = now + auto.hours * 3_600_000
      this.autoIssue = undefined
    } catch (e) {
      if (revision !== this.planRevision) return
      this.next = now + RETRY
      this.autoIssue = '自动检测没有开始：' + (e instanceof Error ? e.message : '未知错误')
    }
    this.persist()
  }
  async start(input: Start) {
    await this.begin((list) => this.jobs(input, list), input.parallel)
  }
  /** Sends the failed requests of one report again, on the same account with the same questions. */
  async retry(id: string) {
    await this.begin((list) => {
      const row = this.db.query('SELECT body FROM runs WHERE id=?').get(id) as { body: string } | null
      if (!row) throw Error('找不到这次检测')
      const report: Report = JSON.parse(row.body)
      const entry = list.find(
        (a) => a.id === report.account && a.models.some((m) => m.id === report.model.id),
      )
      if (!entry) throw Error('原账号或模型不可用')
      const lost = (t: Task) => t.status === 'error' || t.status === 'cancelled'
      if (!report.tasks.some(lost)) throw Error('这次检测没有需要补测的部分')
      if (report.bank && report.bank !== this.detector?.builtAt) throw Error('参考库已变化，请重新检测')
      report.tasks = report.tasks.map((t) => (lost(t) ? reset(t) : t))
      report.ended = undefined
      // Explicit retries have a fixed request budget, including economy mode.
      return [{ report, entry, directory: list, spare: [] }]
    })
  }
  private jobs({ targets, mode, timeout, effort, parallel }: Start, list: Entry[], auto = false): Job[] {
    if (
      !['both', 'lite', 'fingerprint', 'ability'].includes(mode) ||
      !Array.isArray(targets) ||
      !targets.length ||
      targets.length > LIMIT ||
      new Set(targets.map((t) => JSON.stringify([t.account, t.model]))).size !== targets.length
    )
      throw Error('请选择 1 至 ' + LIMIT + ' 项不重复的检测')
    if (!Number.isInteger(parallel) || parallel < 1 || parallel > MOST)
      throw Error('同时检测的账号数为 1 至 ' + MOST)
    if (!Number.isInteger(timeout) || timeout < 10 || timeout > 600) throw Error('超时范围为 10 至 600 秒')
    if (mode !== 'ability' && !this.detector) throw Error('请先下载指纹参考库')
    const batch = crypto.randomUUID()
    const { tasks, spare } = plan(mode, this.settings.quiz ?? initialQuiz, auto)
    return targets.map((t) => {
      const entry = list.find((a) => a.id === t.account)
      if (entry && !entry.enabled && t.allowDisabled !== true)
        throw Error('账号已停用，请刷新后手动选择')
      const model = entry?.models.find((m) => m.id === t.model)
      if (!entry || !model) throw Error('账号或模型已变更，请刷新')
      if (typeof effort !== 'string' || (effort && !model.efforts.includes(effort)))
        throw Error('所选模型不支持该推理档位')
      return {
        entry,
        directory: list,
        spare: structuredClone(spare),
        report: {
          id: crypto.randomUUID(),
          batch,
          account: entry.id,
          name: entry.name,
          provider: entry.provider,
          model,
          mode,
          effort,
          timeout,
          auto: auto || undefined,
          started: Date.now(),
          attempts: 0,
          bank: mode === 'ability' ? undefined : this.detector?.builtAt,
          tasks: structuredClone(tasks),
        },
      }
    })
  }
  private async begin(make: (list: Entry[]) => Job[], parallel = PARALLEL, auto = false) {
    if (this.busy) throw Error('已有任务进行中')
    const controller = (this.controller = new AbortController())
    this.automatic = auto
    this.current = []
    let running = false
    try {
      const list = await this.directory()
      if (controller.signal.aborted) return
      const jobs = make(list)
      this.current = jobs.map((j) => j.report)
      this.issue = undefined
      running = true
      void this.execute(jobs, parallel, controller.signal)
        .catch(() => {
          this.issue = '本机历史保存失败，请检查存储权限'
        })
        .finally(() => {
          this.controller = undefined
          this.automatic = false
        })
    } catch (e) {
      if (!controller.signal.aborted) throw e
    } finally {
      if (!running) {
        this.controller = undefined
        this.automatic = false
      }
    }
  }
  /** Accounts run side by side. Jobs of one account wait for each other, so it never gets more requests. */
  private async execute(jobs: Job[], parallel: number, signal: AbortSignal) {
    const dropped = new Set<string>()
    const lanes = [...Map.groupBy(jobs, (j) => j.entry.id).values()]
    const worker = async () => {
      for (let lane = lanes.shift(); lane; lane = lanes.shift())
        for (const job of lane) if (await this.check(job, signal)) dropped.add(job.entry.displayName)
    }
    // Every worker settles before the batch counts as over, even when one cannot save.
    const ends = await Promise.allSettled(Array.from({ length: parallel }, worker))
    const broken = ends.find((x) => x.status === 'rejected')
    if (broken) throw broken.reason
    if (this.automatic && !signal.aborted && dropped.size && this.settings.auto.notify) {
      const names = [...dropped].slice(0, 3).join('、') + (dropped.size > 3 ? ' 等' : '')
      try {
        await this.alert(dropped.size + ' 个账号疑似降了', names + '。打开「降了么」查看报告。')
      } catch {
        this.autoIssue = '有账号疑似降了，但系统通知没有发出'
      }
    }
  }
  /** Runs and saves one report. Tells whether a scheduled run found a new drop. */
  private async check({ entry, directory, report: r, spare }: Job, signal: AbortSignal) {
    if (!r.attempts) r.started = Date.now()
    const round = AbortSignal.any([signal, AbortSignal.timeout(Math.max(240, r.timeout + 90) * 1000)])
    await this.drain(r, entry.pin, signal, round, directory)
    // Another sample cannot help when the bank does not hold the declared model.
    const first = r.tasks.find((t) => t.kind === 'fingerprint')
    if (spare.length && first?.status === 'done' && !round.aborted && !r.scoreError) {
      if (r.rank && r.rank.known !== false && r.rank.status !== 'quick') {
        r.tasks.splice(1, 0, ...spare)
        await this.drain(r, entry.pin, signal, round, directory)
      }
    }
    r.ended = Date.now()
    if (!r.attempts) return false
    // Tell the user once per change, and look past runs that never finished.
    const last =
      r.auto && verdict(r).kind === 'drop'
        ? this.recent(r.account, r.model.id).find((x) => x.id !== r.id && verdict(x).kind !== 'fail')
        : r
    this.save(r)
    return last !== r && (!last || verdict(last).kind !== 'drop')
  }
  /** Sends every queued task of one report, at most three at once and never on another account. */
  private async drain(r: Report, pin: string, signal: AbortSignal, round: AbortSignal, directory: Entry[]) {
    const pending = r.tasks.filter((t) => t.status === 'queued')
    const work = async (t: Task) => {
      const reason = (e?: unknown) =>
        signal.aborted
          ? '已停止'
          : round.aborted
            ? '整轮超时'
            : e instanceof Error
              ? e.message.slice(0, 140)
              : '请求失败'
      if (round.aborted) {
        t.status = signal.aborted ? 'cancelled' : 'error'
        t.error = reason()
        return
      }
      try {
        r.attempts++
        await this.request(r, t, pin, round, { directory })
        round.throwIfAborted()
        if (t.questions) t.grades = grade(t.questions, t.text)
        t.status = 'done'
      } catch (e) {
        t.status = signal.aborted ? 'cancelled' : 'error'
        t.error = reason(e)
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
    const worker = async () => {
      while (pending.length) await work(pending.shift()!)
    }
    await Promise.all([worker(), worker(), worker()])
  }
  private save(r: Report) {
    this.db.query('INSERT OR REPLACE INTO runs VALUES(?,?,?)').run(r.id, r.ended!, JSON.stringify(r))
    this.db
      .query(
        `DELETE FROM runs WHERE id IN (
           SELECT id FROM runs WHERE json_extract(body,'$.account')=? AND json_extract(body,'$.model.id')=?
           ORDER BY stamp DESC LIMIT -1 OFFSET ${KEPT})`,
      )
      .run(r.account, r.model.id)
    this.saved++
  }
  cancel() {
    this.download?.abort()
    this.controller?.abort()
  }
  close() {
    this.cancel()
    this.db.close()
  }
}
