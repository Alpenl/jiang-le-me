import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Check, ChevronRight, Clock, ListChecks } from 'lucide-react'
import type { Account, Auto, Choice, Mode, Model, Report, Settings, Snapshot, Target } from '../src/schema'
import { initialQuiz } from '../src/quiz'
import { QuestionPicker } from './QuestionPicker'
import { intervalLabel, intervals, calls, complete, defaults, groupModels, modelsOf, MOST, PARALLEL, schedulePlan, summaryOf, usable, verdict } from '../src/schema'
import { Glyph, going, Mark, Menu, ModelMenu, ModelPicks, modes, Segments, short, span, Trend, when } from './parts'
import { Detail } from './Detail'
import './theme'
import './style.css'

const key = document.querySelector<HTMLMetaElement>('meta[name=jlm-session]')!.content
let reloading = false
async function api(path: string, body?: object) {
  const response = await fetch('./' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-JLM': key, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const value = await response.json()
  // A Magpie plugin host restart creates a new page nonce. Never replay a POST.
  if (!reloading && response.status === 403 && value.error === '页面已过期，请刷新') {
    reloading = true
    location.reload()
  }
  if (!response.ok) throw Error(value.error || '本机服务异常')
  return value
}

/** One line of the list: an account tested on one model. */
type Row = { key: string; account: Account; model?: Model }
const keyOf = (account: string, model = '') => account + '|' + model

type State = Snapshot & { history: Report[] }
const empty: State = { active: [], history: [], rev: '', busy: false, bank: '', settings: defaults }

const asTarget = (x: Row): Target => ({
  account: x.account.id,
  model: x.model!.id,
  allowDisabled: !x.account.enabled,
})

function AutoMenu({
  accounts,
  settings,
  picks,
  choose,
  next,
  saving,
  save,
}: {
  accounts: Account[]
  settings: Settings
  picks: Row[]
  choose: () => void
  next?: number
  saving: boolean
  save: (next: Partial<Auto>) => void
}) {
  const { auto } = settings
  const { targets, skipped } = schedulePlan(accounts, settings)
  const fixed = !!auto.targets || !!auto.accounts.length
  const byId = new Map(accounts.map((a) => [a.id, a]))
  const count = new Set(targets.map((t) => t.account)).size
  const off = new Set(targets.filter((t) => !byId.get(t.account)?.enabled).map((t) => t.account)).size
  const pickedOff = new Set(picks.filter((x) => !x.account.enabled).map((x) => x.account.id)).size
  const applied = auto.targets?.length === picks.length && picks.every((x) =>
    auto.targets?.some((t) => t.account === x.account.id && t.model === x.model?.id &&
      t.allowDisabled === !x.account.enabled))
  const estimate = (n: number) => span(calls(auto.mode), (n * 24) / auto.hours)
  return (
    <Menu
      label={
        <>
          <Clock size={14} aria-hidden className={auto.on ? 'ok' : ''} />
          {auto.on ? `每 ${intervalLabel(auto.hours)}自动测` : '自动检测'}
        </>
      }
      name={auto.on ? `自动检测，每 ${intervalLabel(auto.hours)}` : '自动检测'}
      className="auto"
    >
      {(close) => (
        <>
          <label className="line">
            <b>自动检测</b>
            <input type="checkbox" role="switch" disabled={saving} checked={auto.on} onChange={() => save({ on: !auto.on })} />
          </label>
          <div className="line q-interval">
            多久一次
            <Segments
              name="多久一次" disabled={saving}
              value={auto.hours}
              options={intervals.map((id) => ({ id, name: intervalLabel(id) }))}
              onPick={(hours) => save({ hours })}
            />
          </div>
          <div className="line">
            检测范围
            <Segments
              name="检测范围"
              disabled={saving}
              value={!fixed ? 'enabled' : picks.length && !applied ? 'pending' : 'fixed'}
              options={[
                { id: 'enabled', name: '全部已启用' },
                { id: 'fixed', name: picks.length
                  ? applied ? `已应用 ${picks.length} 项` : `应用勾选 ${picks.length} 项`
                  : fixed ? '指定范围' : '按勾选', disabled: !picks.length || applied },
              ]}
              onPick={(id) => {
                if (id === 'enabled') save({ accounts: [], targets: undefined })
                else if (picks.length) save({
                  accounts: [...new Set(picks.map((x) => x.account.id))],
                  targets: picks.map(asTarget),
                })
              }}
            />
          </div>
          <div className="scope">
            <details>
              <summary>
                <ChevronRight size={13} aria-hidden />
                当前计划 · {count} 个账号 · {targets.length} 项
                {!!off && <span className="unsure">（含 {off} 个未启用）</span>}
              </summary>
              <ul>
                {targets.map((t) => (
                  <li key={keyOf(t.account, t.model)}>
                    {byId.get(t.account)?.name} · {short(t.model)}
                    {!byId.get(t.account)?.enabled && <span className="unsure"> · 未启用</span>}
                  </li>
                ))}
              </ul>
            </details>
            {!!skipped && <p className="unsure">{skipped} 项不可用，已跳过。请重新勾选。</p>}
            {!!picks.length && !applied ? (
              <p>应用后每天约 {estimate(picks.length)} 次请求{pickedOff
                ? `，含 ${pickedOff} 个未启用账号，会消耗其额度。`
                : '。'}</p>
            ) : !picks.length ? (
              <p>{fixed ? '重新勾选并应用可替换当前计划。' : '先在列表勾选，再点「应用勾选」固定账号和模型。'}</p>
            ) : null}
          </div>
          <div className="line">
            怎么测
            <Segments
              name="怎么测" disabled={saving}
              value={auto.mode}
              options={modes}
              onPick={(mode) => save({ mode })}
            />
          </div>
          {auto.mode !== 'fingerprint' && (
            <div className="line">
              自动检测题目
              <button disabled={saving} onClick={() => { close(); choose() }}>
                选题 · {(settings.quiz ?? initialQuiz).scheduled.length} 题
              </button>
            </div>
          )}
          <label className="line">
            疑似降了时通知我
            <input
              type="checkbox"
              role="switch"
              disabled={saving || auto.mode === 'ability'}
              checked={auto.mode !== 'ability' && auto.notify}
              onChange={() => save({ notify: !auto.notify })}
            />
          </label>
          <p className="note foot">
            {auto.on ? '每天约' : '开启后每天约'} {estimate(targets.length)} 次请求。Magpie 开着时才会运行。
            {auto.mode === 'ability' && '只做智商题不判定模型降级。'}
            {next && `下次 ${when(next)}。`}
          </p>
        </>
      )}
    </Menu>
  )
}

/** A checkbox that can also stand for a partly chosen group. */
function Pick({
  name,
  on,
  some,
  disabled,
  onPick,
}: {
  name: string
  on: boolean
  some?: boolean
  disabled?: boolean
  onPick: (on: boolean) => void
}) {
  return (
    <label className="pick">
      <input
        type="checkbox"
        aria-label={name}
        checked={on}
        disabled={disabled}
        ref={(el) => {
          if (el) el.indeterminate = !on && !!some
        }}
        onChange={(e) => onPick(e.target.checked)}
      />
    </label>
  )
}

function Welcome({ count, ready, bank }: { count: number; ready: boolean; bank: boolean }) {
  if (!count)
    return (
      <article className="detail welcome">
        <h2>{ready ? '没有可检测的账号' : '正在读取账号'}</h2>
        {ready && <p>在 Magpie 里添加带有可测模型的账号，再回到这里。</p>}
      </article>
    )
  return (
    <article className="detail welcome">
      <h2>看看你的账号有没有被换成小模型</h2>
      <p>已从 Magpie 读到 {count} 个账号，每个账号都用这两种办法检查。</p>
      <div>
        <div className="tile">
          <div className="sample" aria-hidden>
            {[9, 22, 14, 27, 11, 18, 30, 8, 20, 25, 12, 16, 28, 10].map((h, i) => (
              <i key={i} style={{ height: h }} />
            ))}
          </div>
          <h3>比指纹</h3>
          <p>让模型随手写一串数字，再和参考库比对。每个模型的习惯都不一样。</p>
        </div>
        <div className="tile">
          <div className="sample" aria-hidden>
            <b>48 × 18 = 864</b>
            <Check size={18} strokeWidth={2.8} className="ok" />
          </div>
          <h3>做智商题</h3>
          <p>勾选内置题或添加自己的题目。每道题单独判分，内置题附解题步骤。</p>
        </div>
      </div>
      {!bank && (
        <p className="note">比指纹要先下载参考库，约 8 MB，慢的网络要一两分钟。只做智商题不用下载。</p>
      )}
    </article>
  )
}

function App() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [state, setState] = useState(empty)
  const [ready, setReady] = useState(false),
    [pending, setPending] = useState(''),
    [bankNotice, setBankNotice] = useState(''),
    [error, setError] = useState(''),
    [offline, setOffline] = useState('')
  const [picking, pickQuestions] = useState<'manual' | 'scheduled'>()
  const [mode, setMode] = useState<Mode>('both'),
    [effort, setEffort] = useState(''),
    [timeout, setTime] = useState(120),
    [parallel, setParallel] = useState(PARALLEL)
  const [chosen, setChosen] = useState<string[]>([]),
    [open, setOpen] = useState(''),
    [query, setQuery] = useState('')
  const stopped = useRef(0),
    req = useRef(0),
    rev = useRef(''),
    read = useRef(0)

  function accept(next: Snapshot) {
    rev.current = next.rev
    setState((old) => ({ ...next, history: next.history ?? old.history }))
  }
  async function sync() {
    const id = ++req.current
    try {
      const next = await api('state?rev=' + encodeURIComponent(rev.current))
      if (id === req.current) accept(next)
    } catch (e) {
      if (id === req.current) setError((e as Error).message)
    }
  }
  async function refresh() {
    if (Date.now() - read.current < 3000) return
    read.current = Date.now()
    try {
      const list: Account[] = await api('accounts')
      setAccounts(list)
      setOffline('')
    } catch (e) {
      setOffline((e as Error).message)
    } finally {
      setReady(true)
    }
  }
  useEffect(() => {
    void refresh()
    void sync()
    const back = () => {
      if (!document.hidden) void refresh()
    }
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      // Only the one-column layout has a list to go back to.
      if (e.key === 'Escape' && innerWidth < 760 && !document.querySelector('dialog[open]')) setOpen('')
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])
  useEffect(() => {
    const t = setInterval(sync, state.busy ? 700 : 5000)
    return () => clearInterval(t)
  }, [state.busy])

  useEffect(() => {
    if (!bankNotice) return
    const timer = setTimeout(() => setBankNotice(''), 6000)
    return () => clearTimeout(timer)
  }, [bankNotice])

  async function post(path: string, body: object = {}) {
    if (path === 'cancel') stopped.current++
    const generation = stopped.current
    setPending(path)
    if (path.startsWith('bank')) setBankNotice('')
    setError('')
    req.current++
    try {
      const next = await api(path, body)
      if (generation !== stopped.current) return false
      req.current++
      accept(next)
      if (path === 'bank/update')
        setBankNotice(next.bankResult === 'current' ? '已是最新' : '已更新')
      else if (path === 'bank') setBankNotice('已下载')
      return true
    } catch (e) {
      if (generation === stopped.current) setError((e as Error).message)
      return false
    } finally {
      if (generation === stopped.current) setPending('')
    }
  }

  const { busy, settings } = state
  const preparing = ['start', 'retry', 'bank', 'bank/update'].includes(pending)
  const bankAction = pending === 'bank/update' ? '正在检查参考库更新' : pending === 'bank' ? '正在下载参考库' : ''
  const lock = busy || !!pending
  const { auto, choice, quiz = initialQuiz } = settings
  function choose(side: 'manual' | 'scheduled') {
    setError('')
    pickQuestions(side)
  }
  const saveSettings = (next: Partial<Settings>) => post('settings', { ...settings, ...next })
  const saveChoice = (next: Partial<Choice>) => saveSettings({ choice: { ...choice, ...next } })

  const testable = accounts.filter(usable)
  const rowsOf = (a: Account): Row[] =>
    usable(a)
      ? modelsOf(a, accounts, choice).map((m) => ({ key: keyOf(a.id, m.id), account: a, model: m }))
      : [{ key: keyOf(a.id), account: a }]
  const rows = accounts.flatMap(rowsOf)
  const all = rows.filter((x) => x.model)
  const current = new Map(state.active.map((r) => [keyOf(r.account, r.model.id), r]))
  const saved = state.history
    .filter((h) => !state.active.some((r) => r.id === h.id && !r.ended))
    .sort((a, b) => a.started - b.started)
  const runsOf = (x: Row) =>
    saved.filter((r) => r.account === x.account.id && r.model.id === x.model?.id).slice(-8)

  // Without a choice the pane follows a running check, then the result most worth a look.
  const outcomes = new Map(
    all.map((x) => {
      const r = runsOf(x).at(-1)
      return [x.key, r && verdict(r)]
    }),
  )
  const running = state.active.filter((r) => going(r) && r.attempts > 0)
  const worst = (['drop', 'unsure', 'fail', 'ok'] as const)
    .map((kind) => all.find((x) => outcomes.get(x.key)?.kind === kind))
    .find(Boolean)
  const summary = summaryOf([...outcomes.values()])
  const done = state.active.filter((r) => r.ended).length
  const steps = state.active.flatMap((r) => (r.ended ? [1] : [complete(r) / r.tasks.length]))
  const overall = steps.length ? steps.reduce((a, b) => a + b, 0) / steps.length : 0

  const picked = all.filter((x) => chosen.includes(x.key))
  const enabled = all.filter((x) => x.account.enabled)
  const targets = chosen.length ? picked : enabled
  const hasDisabled = all.length > enabled.length
  const showPicks = all.length > 0
  const people = (list: Row[]) => [...new Set(list.map((x) => x.account.id))]
  const levelsOf = (list: Row[]) => {
    const sets = list.map((x) => x.model!.efforts)
    return (sets[0] ?? []).filter((l) => sets.every((s) => s.includes(l)))
  }
  const levels = levelsOf(targets)
  const way = modes.find((m) => m.id === mode)!
  const needBank = !state.bank && mode !== 'ability'
  async function start(list: Row[]) {
    if (needBank && !(await post('bank'))) return
    const ok = await post('start', {
      targets: list.map(asTarget),
      mode,
      timeout,
      effort: levelsOf(list).includes(effort) ? effort : '',
      parallel,
    })
    // One check stays in view. A batch lets the pane follow along.
    if (ok && list.length > 1) setOpen('')
  }

  const search = query.trim().toLowerCase()
  const shown = rows.filter((x) =>
    [x.account.providerName, x.account.name, x.model?.id ?? ''].join(' ').toLowerCase().includes(search),
  )
  const groups = [...new Set(shown.map((x) => x.account.provider))].map((provider) => {
    const mine = shown.filter((x) => x.account.provider === provider)
    return {
      provider,
      name: mine[0].account.providerName,
      rows: mine,
      ready: mine.filter((x) => x.model).map((x) => x.key),
      picks: groupModels(provider, accounts, choice),
      models: [
        ...new Set(testable.filter((a) => a.provider === provider).flatMap((a) => a.models.map((m) => m.id))),
      ],
    }
  })
  const toggle = (keys: string[], on: boolean) =>
    setChosen((c) => (on ? [...new Set([...c, ...keys])] : c.filter((x) => !keys.includes(x))))

  const follow = running[0] && keyOf(running[0].account, running[0].model.id)
  const detail = rows.find((x) => x.key === (open || (busy ? follow : worst?.key)))
  /** Swaps the model of one line, for this account only. */
  async function swap({ account, model }: Row, id: string) {
    const mine = modelsOf(account, accounts, choice).map((m) => m.id)
    if (!mine.includes(id)) {
      const next = mine.map((m) => (m === model!.id ? id : m))
      const own = { ...choice.own, [account.id]: next }
      const group = groupModels(account.provider, accounts, choice)
      if (next.length === group.length && next.every((m) => group.includes(m))) delete own[account.id]
      if (!(await saveChoice({ own }))) return
    }
    setOpen(keyOf(account.id, id))
  }
  const warning = error || state.issue || offline
  const nameOf = (id?: string) => accounts.find((a) => a.id === id)?.name ?? ''

  return (
    <main className={open ? 'opened' : ''}>
      <header className="top">
        <span className="logo" aria-hidden>
          <svg viewBox="0 0 24 24">
            <rect x="3" y="4" width="4.6" height="16" rx="1.6" />
            <rect x="9.7" y="9.5" width="4.6" height="10.5" rx="1.6" />
            <rect x="16.4" y="15" width="4.6" height="5" rx="1.6" />
          </svg>
        </span>
        <h1>降了么</h1>
        <button
          className="bank"
          disabled={lock}
          aria-live="polite"
          title={state.bank ? '参考库构建时间 ' + state.bank.slice(0, 16).replace('T', ' ') + ' UTC，点击检查更新' : '下载参考库，约 8 MB'}
          onClick={() => post(state.bank ? 'bank/update' : 'bank')}
        >
          <i className={state.bank ? 'ok' : ''} />
          {bankAction || (state.bank ? '参考库 ' + state.bank.slice(5, 10).replace('-', '/') : '参考库未下载')}
          {!bankAction && bankNotice && <span className="ok">· {bankNotice}</span>}
        </button>
        <AutoMenu
          accounts={accounts}
          settings={settings}
          picks={picked}
          choose={() => choose('scheduled')}
          saving={!!pending}
          next={state.next}
          save={(next) => saveSettings({ auto: { ...auto, ...next } })}
        />
      </header>
      {picking && (
        <QuestionPicker value={quiz} source={picking} close={() => pickQuestions(undefined)}
          saving={!!pending} error={error} save={(quiz) => saveSettings({ quiz })} />
      )}
      {busy || preparing ? (
        <section className="bar-card busy" aria-label={bankAction || '检测进度'}>
          <div>
            <i className="spin" aria-hidden />
            <div>
              <b>
                {bankAction || (running.length > 1
                  ? `正在同时检测 ${running.length} 个账号`
                  : running.length
                    ? '正在检测 ' + nameOf(running[0].account)
                    : '正在准备')}
              </b>
              <small>
                {bankAction
                  ? state.bank ? '有新版时会自动下载，更新失败会保留现有版本' : '首次下载约 8 MB，请稍候'
                  : `完成 ${done} / ${state.active.length}，可以离开这个页面，回来再看`}
              </small>
            </div>
            <button disabled={pending === 'cancel'} onClick={() => post('cancel')}>
              {bankAction ? '取消' : '停止检测'}
            </button>
          </div>
          {!bankAction && <span className="bar">
            <i style={{ width: overall * 100 + '%' }} />
          </span>}
        </section>
      ) : (
        <section className="bar-card" aria-label="检测设置">
          <div>
            <Segments name="检测方式" value={mode} options={modes} onPick={setMode} />
            {mode !== 'fingerprint' && (
              <button className="q-pick" disabled={lock} onClick={() => choose('manual')}>
                <ListChecks size={15} aria-hidden />选题 · {quiz.manual.length} 题
              </button>
            )}
            <div className="field">
              推理
              <Segments
                name="推理档位"
                value={levels.includes(effort) ? effort : ''}
                options={[{ id: '', name: '默认' }, ...levels.map((id) => ({ id, name: id }))]}
                onPick={setEffort}
              />
            </div>
            <label className="field" title="等待首个答案的最长时间">
              超时
              <input
                type="number"
                min={10}
                max={600}
                value={timeout || ''}
                onChange={(e) => setTime(+e.target.value)}
              />
              秒
            </label>
            <label className="field" title="同时检测几个账号。同一个账号的几个模型会依次检测">
              并发
              <input
                type="number"
                min={1}
                max={MOST}
                value={parallel || ''}
                onChange={(e) => setParallel(+e.target.value)}
              />
            </label>
            <button className="primary" disabled={lock || !targets.length} onClick={() => start(targets)}>
              {pending === 'bank'
                ? '正在下载参考库'
                : needBank
                  ? '下载参考库并检测'
                  : picked.length
                    ? `检测选中的 ${picked.length} 项`
                    : hasDisabled ? '检测已启用' : '检测全部'}
            </button>
          </div>
          <div className="note">
            <span>{way.info}</span>
            {chosen.length > picked.length && (
              <button className="plain" onClick={() => setChosen(picked.map((x) => x.key))}>
                清除 {chosen.length - picked.length} 项失效勾选
              </button>
            )}
            {hasDisabled && (
              <span>{picked.some((x) => !x.account.enabled)
                ? '包含未启用账号，会使用其额度。'
                : '未启用账号可单独检测，或勾选后加入计划。'}</span>
            )}
            <span>
              {targets.length > 0 &&
                [
                  people(targets).length + ' 个账号',
                  targets.length > people(targets).length && targets.length + ' 项检测',
                  `共 ${span(calls(mode), targets.length)} 次请求`,
                  '用各账号自己的额度',
                ]
                  .filter(Boolean)
                  .join('，')}
            </span>
          </div>
        </section>
      )}
      {warning && (
        <div className="alert" role="alert">
          {warning}
          {!error && !state.issue && offline && (
            <button
              onClick={() => {
                read.current = 0
                void refresh()
              }}
            >
              重试
            </button>
          )}
        </div>
      )}
      <div className="body">
        <nav className={'list' + (accounts.length > 8 ? ' long' : '')} aria-label="账号">
          <div className="title">
            {showPicks && (
              <Pick
                name={hasDisabled ? '选择全部，含未启用账号' : '选择全部'}
                on={picked.length === all.length}
                some={picked.length > 0}
                onPick={(on) => setChosen(on ? all.map((x) => x.key) : [])}
              />
            )}
            <h2>{picked.length ? `已选 ${picked.length} 项` : `${testable.length} 个账号`}</h2>
            {!busy && summary.label && <small className={summary.kind}>{summary.label}</small>}
          </div>
          {accounts.length > 8 && (
            <input
              type="search"
              placeholder="搜索账号、供应商或模型"
              aria-label="搜索账号"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          {groups.map((g) => (
            <section key={g.provider} aria-label={g.name}>
              <div className="head">
                {showPicks && (
                  <Pick
                    name={'选择全部 ' + g.name}
                    on={g.ready.length > 0 && g.ready.every((k) => chosen.includes(k))}
                    some={g.ready.some((k) => chosen.includes(k))}
                    disabled={!g.ready.length}
                    onPick={(on) => toggle(g.ready, on)}
                  />
                )}
                <Mark name={g.name} />
                <h3>{g.name}</h3>
                {g.models.length > 0 && (
                  <ModelPicks
                    models={g.models}
                    picks={g.picks}
                    name={g.name + ' 检测模型'}
                    disabled={busy}
                    lock={lock}
                    onPick={(ids) => saveChoice({ group: { ...choice.group, [g.provider]: ids } })}
                  />
                )}
              </div>
              {g.rows.map((x) => {
                const { account: a, model } = x
                const runs = runsOf(x)
                const r = runs.at(-1)
                const v = r && verdict(r)
                const now = busy ? current.get(x.key) : undefined
                const wait = going(now)
                const run = wait && now!.attempts > 0
                const label = wait
                  ? run
                    ? '检测中'
                    : '排队中'
                  : (v?.label ?? (model ? '还没测' : '没有可测的模型'))
                const why = wait
                  ? run && `完成 ${complete(now!)} / ${now!.tasks.length}`
                  : v?.why || (r && when(r.started))
                // The heading already names the model when the whole group shares one.
                const named = model && (g.picks.length > 1 || model.id !== g.picks[0])
                const title = a.name + (a.enabled ? '' : '（未启用）') + (named ? ' ' + short(model.id) : '')
                return (
                  <div key={x.key} className="row" aria-current={x === detail ? 'true' : undefined}>
                    {showPicks && (
                      <Pick
                        name={'选择 ' + title}
                        on={chosen.includes(x.key)}
                        disabled={!model}
                        onPick={(on) => toggle([x.key], on)}
                      />
                    )}
                    <button aria-label={`${title}，${label}，查看报告`} onClick={() => setOpen(x.key)}>
                      {run ? (
                        <i className="spin" aria-hidden />
                      ) : (
                        <Glyph kind={wait ? 'none' : (v?.kind ?? 'none')} />
                      )}
                      <span className="who">
                        <span>{a.name}</span>
                        {named && <span className="model">{short(model.id)}</span>}
                        <small>
                          {!a.enabled && '未启用 · '}
                          <b className={wait ? (run ? 'live' : '') : v?.kind}>{label}</b>
                          {why && ' ' + why}
                        </small>
                      </span>
                      {model && <Trend runs={runs} />}
                    </button>
                  </div>
                )
              })}
            </section>
          ))}
          {ready && search && !groups.length && <p className="note none">没有匹配的账号。</p>}
          {ready && !accounts.length && <p className="note none">在 Magpie 里添加带有可测模型的账号，再回到这里。</p>}
        </nav>
        {!detail && <Welcome count={testable.length} ready={ready} bank={!!state.bank} />}
        {detail && (
          <Detail
            key={detail.key}
            name={detail.account.name}
            usable={!!detail.model}
            enabled={detail.account.enabled}
            model={detail.model?.id ?? ''}
            models={detail.account.models.map((m) => m.id)}
            runs={runsOf(detail)}
            active={busy ? current.get(detail.key) : undefined}
            peers={[...state.active, ...saved].filter(
              (r, i, list) => list.findIndex((x) => x.id === r.id) === i,
            )}
            lock={lock}
            bank={state.bank}
            onModel={(id) => swap(detail, id)}
            onAgain={() => start([detail])}
            onRetry={(id) => post('retry', { id })}
            onClose={() => setOpen('')}
          />
        )}
      </div>
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
