export type Mode = 'both' | 'lite' | 'fingerprint' | 'ability'
export type Model = {
  id: string
  title?: string
  api: 'responses' | 'chat_completions' | 'messages'
  efforts: string[]
}
export type Account = {
  id: string
  name: string
  provider: string
  providerName: string
  enabled: boolean
  models: Model[]
}
export type Target = { account: string; model: string; allowDisabled?: boolean }
export type Step = { text: string; calc: string; value: string }
/** `prompt` is what the model sees. `ask`, `code` and `items` are the same question laid out for people. */
export type Question = {
  name: string
  key: string
  prompt: string
  answer: string
  ask?: string
  code?: string
  items?: number[]
  steps?: Step[]
}
export type Grade = { name: string; expected: string; actual: string; pass: boolean }
export type Task = {
  kind: 'fingerprint' | 'ability'
  prompt: string
  expected: number
  questions?: Question[]
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled'
  count: number
  text: string
  error?: string
  started?: number
  elapsed?: number
  firstByte?: number
  firstText?: number
  model?: string
  route?: 'confirmed' | 'mismatch' | 'unknown'
  routeSource?: 'header' | 'usage'
  tokens?: number
  grades?: Grade[]
}
export type Candidate = { name: string; score: number; probability?: number | null; family?: string }
export type Ranking = {
  used: number
  decision: string
  top: string
  /** Whether the reference bank holds the declared model. */
  known?: boolean
  probability: number | null
  candidates: Candidate[]
  /** `quick`: the only sample of an economy run already points at the declared model, uncalibrated. */
  status: 'match' | 'quick' | 'different' | 'partial' | 'unknown'
}
export type Report = {
  batch?: string
  id: string
  account: string
  name: string
  provider: string
  model: Model
  mode: Mode
  effort: string
  timeout: number
  auto?: boolean
  started: number
  ended?: number
  bank?: string
  tasks: Task[]
  rank?: Ranking
  scoreError?: string
  attempts: number
}
export type QuizSet = {
  manual: string[]
  scheduled: string[]
  custom: Pick<Question, 'key' | 'name' | 'prompt' | 'answer'>[]
}
export const intervals = [0.5, 1, 6, 12, 24]
export const intervalLabel = (hours: number) => hours === 0.5 ? '30 分钟' : hours + ' 小时'
export type Auto = {
  on: boolean
  hours: number
  /** Legacy selection. Empty without targets means every enabled account. */
  accounts: string[]
  /** Explicit, non-empty selection captured when the user applies checked rows. */
  targets?: Target[]
  mode: Mode
  notify: boolean
}
/** Which models to test: per provider, with per-account exceptions. */
export type Choice = { group: Record<string, string[]>; own: Record<string, string[]> }
export type Settings = { auto: Auto; choice: Choice; quiz?: QuizSet }
export type Snapshot = {
  busy: boolean
  active: Report[]
  /** Changes whenever `history` does. A client that already holds this revision gets no history. */
  rev: string
  history?: Report[]
  bank: string
  settings: Settings
  next?: number
  issue?: string
}

/** How many accounts run at once unless the user picks another number, and the most they can pick. */
export const PARALLEL = 3
export const MOST = 10
export const defaults: Settings = {
  auto: { on: false, hours: 12, accounts: [], mode: 'lite', notify: true },
  choice: { group: {}, own: {} },
}
/** `claude-opus-4-6-20260205` is `claude-opus-4.6` released on `0205`. The reference bank writes `-0205`. */
function release(id: string) {
  const name = id.split('/').pop()!.trim().toLowerCase()
  let day = name.match(/-(?:(20\d\d)-?)?(0[1-9]|1[0-2])-?(0[1-9]|[12]\d|3[01])$/)
  if (day && new Date(Date.UTC(Number(day[1] || 2000), Number(day[2]) - 1, Number(day[3]))).getUTCDate() !== Number(day[3]))
    day = null
  return {
    base: (day ? name.slice(0, day.index) : name).replace(/(\d)-(?=\d)/g, '$1.'),
    year: day?.[1],
    day: day ? day[2] + day[3] : '',
  }
}
/** A name without a date stands for any release of that model. Two different dates are two releases. */
export function sameModel(a: string, b: string) {
  const [x, y] = [release(a), release(b)]
  return x.base === y.base && (!x.day || !y.day || (x.day === y.day && (!x.year || !y.year || x.year === y.year)))
}
// Magpie permits explicitly pinned requests even when normal routing is off.
export const usable = (a: Account) => a.models.length > 0
export const schedulable = (a: Account) => a.enabled && usable(a)
/** The provider's current models: the saved ones, else the first model of its first usable account. */
export function groupModels(provider: string, list: Account[], choice: Choice): string[] {
  const mine = list.filter((a) => a.provider === provider && usable(a))
  const saved = (choice.group[provider] ?? []).filter((id) =>
    mine.some((a) => a.models.some((m) => m.id === id)),
  )
  return saved.length ? saved : mine.slice(0, 1).map((a) => a.models[0].id)
}
export function modelsOf(a: Account, list: Account[], choice: Choice): Model[] {
  const has = (ids: string[] = []) => a.models.filter((m) => ids.includes(m.id))
  const own = has(choice.own[a.id])
  if (own.length) return own
  const group = has(groupModels(a.provider, list, choice))
  return group.length ? group : a.models.slice(0, 1)
}

/** Both the menu estimate and the timer must use the same account/model pairs.
 * Old account-only schedules stay enabled-only until the user replaces them. */
export function schedulePlan(list: Account[], { auto, choice }: Settings) {
  if (auto.targets) {
    const targets = auto.targets.filter((target) => {
      const account = list.find((a) => a.id === target.account)
      return account && (account.enabled || target.allowDisabled === true)
        && account.models.some((model) => model.id === target.model)
    })
    return { targets, skipped: auto.targets.length - targets.length }
  }
  const chosen = list.filter(
    (a) => schedulable(a) && (!auto.accounts.length || auto.accounts.includes(a.id)),
  )
  return {
    targets: chosen.flatMap((a): Target[] =>
      modelsOf(a, list, choice).map((m) => ({ account: a.id, model: m.id })),
    ),
    skipped: Math.max(0, auto.accounts.length - chosen.length),
  }
}

export const complete = (r: Report) => r.tasks.filter((t) => t.status === 'done').length
export const ability = (r: Report) => r.tasks.find((t) => t.kind === 'ability')?.grades
export const failed = (r: Report) => r.tasks.filter((t) => t.status === 'error' || t.status === 'cancelled')
/** Fewest and most requests one account can take. */
export const calls = (m: Mode): [number, number] =>
  ({ both: [4, 4], lite: [2, 4], fingerprint: [3, 3], ability: [1, 1] })[m] as [number, number]

export type Verdict = { kind: 'ok' | 'drop' | 'unsure' | 'fail'; label: string; why: string }
export function verdict(r: Report): Verdict {
  const rank = r.rank
  const wrong = ability(r)?.filter((g) => !g.pass).length ?? 0
  const missed = wrong ? '答错 ' + wrong + ' 题' : ''
  // Three calibrated samples settle the fingerprint, whatever happened to the quiz request.
  if (rank?.status === 'different') return { kind: 'drop', label: '疑似降了', why: '更像 ' + rank.top }
  const lost = failed(r)
  const fail = (why: string): Verdict => ({ kind: 'fail', label: '没测成', why })
  if (lost.some((t) => t.route === 'mismatch')) return fail('应答的不是这个账号')
  if (lost.some((t) => t.status === 'cancelled')) return fail('中途停止')
  if (lost.length) {
    if (lost.length === r.tasks.length) return fail(lost[0].error || '请求失败')
    const prints = lost.filter((t) => t.kind === 'fingerprint').length
    return fail(prints ? prints + ' 份指纹没测成' : '智商题没答完')
  }
  if (r.scoreError) return fail(r.scoreError)
  if (!rank) {
    if (r.mode !== 'ability') return fail('没有指纹结果')
    return missed
      ? { kind: 'unsure', label: '拿不准', why: missed }
      : { kind: 'ok', label: '答题正常', why: '没有比对指纹' }
  }
  const matched = rank.status === 'match' || rank.status === 'quick'
  const doubt = matched
    ? '指纹一致'
    : rank.known === false
      ? '参考库里没有这个模型'
      : rank.decision === 'not_model'
        ? '数字不像模型写的'
        : '指纹证据不够'
  if (!matched || missed)
    return { kind: 'unsure', label: '拿不准', why: [doubt, missed].filter(Boolean).join('，') }
  return { kind: 'ok', label: '没降', why: '' }
}

/** Only a complete group of positive results gets a green summary. */
export function summaryOf(rows: (Verdict | undefined)[]): Pick<Verdict, 'kind' | 'label'> {
  const count = (kind: Verdict['kind']) => rows.filter((r) => r?.kind === kind).length
  const done = rows.filter(Boolean).length
  if (!done) return { kind: 'unsure', label: '' }
  const drops = count('drop'), errors = count('fail'), uncertain = count('unsure')
  if (drops) return { kind: 'drop', label: drops + ' 项疑似降了' }
  if (errors) return { kind: 'fail', label: errors + ' 项没测成' }
  if (uncertain) return { kind: 'unsure', label: uncertain + ' 项拿不准' }
  if (done < rows.length) return { kind: 'unsure', label: '已测 ' + done + ' / ' + rows.length + ' 项' }
  const quiz = rows.filter((r) => r?.why === '没有比对指纹').length
  return { kind: 'ok', label: quiz === done ? '答题正常' : quiz ? '已测项目正常' : '没有发现降级' }
}
