import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Check, Clock } from 'lucide-react'
import type { Account, Auto, Choice, Mode, Report, Settings, Snapshot } from '../src/schema'
import { calls, complete, defaults, groupModel, modelOf, usable, verdict } from '../src/schema'
import { Glyph, going, Mark, Menu, ModelMenu, modes, Segments, short, span, Trend, when } from './parts'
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

type State = Snapshot & { history: Report[] }
const empty: State = { active: [], history: [], rev: '', busy: false, bank: '', settings: defaults }

function AutoMenu({
  auto,
  count,
  picks,
  next,
  save,
}: {
  auto: Auto
  count: number
  picks: string[]
  next?: number
  save: (next: Partial<Auto>) => void
}) {
  const some = picks.length || auto.accounts.length
  const daily = (count * 24) / auto.hours
  return (
    <Menu
      label={
        <>
          <Clock size={14} aria-hidden className={auto.on ? 'ok' : ''} />
          {auto.on ? `每 ${auto.hours} 小时自动测` : '自动检测'}
        </>
      }
      name={auto.on ? `自动检测，每 ${auto.hours} 小时` : '自动检测'}
      className="auto"
    >
      {() => (
        <>
          <label className="line">
            <b>自动检测</b>
            <input type="checkbox" role="switch" checked={auto.on} onChange={() => save({ on: !auto.on })} />
          </label>
          <div className="line">
            多久一次
            <Segments
              name="多久一次"
              value={auto.hours}
              options={[6, 12, 24].map((id) => ({ id, name: id + ' 小时' }))}
              onPick={(hours) => save({ hours })}
            />
          </div>
          <div className="line">
            测哪些
            <Segments
              name="测哪些"
              value={auto.accounts.length ? 'some' : 'all'}
              options={[
                { id: 'all', name: '全部账号' },
                { id: 'some', name: some ? `选中的 ${some} 个` : '选中的账号', disabled: !some },
              ]}
              onPick={(id) => save({ accounts: id === 'all' ? [] : picks.length ? picks : auto.accounts })}
            />
          </div>
          {!some && <p className="note">只测一部分时，先点列表上方的「选择」挑账号。</p>}
          <div className="line">
            怎么测
            <Segments
              name="怎么测"
              value={auto.mode}
              options={[
                { id: 'lite', name: '省额度' },
                { id: 'both', name: '综合检测' },
              ]}
              onPick={(mode) => save({ mode })}
            />
          </div>
          <label className="line">
            疑似降了时通知我
            <input
              type="checkbox"
              role="switch"
              checked={auto.notify}
              onChange={() => save({ notify: !auto.notify })}
            />
          </label>
          <p className="note foot">
            每天约 {span(calls(auto.mode), daily)} 次请求。Magpie 开着时才会运行。
            {next && `下次 ${when(next)}。`}
          </p>
        </>
      )}
    </Menu>
  )
}

function Welcome({ count, ready, bank }: { count: number; ready: boolean; bank: boolean }) {
  if (!count)
    return (
      <article className="detail welcome">
        <h2>{ready ? '没有可检测的账号' : '正在读取账号'}</h2>
        {ready && <p>在 Magpie 里启用一个账号，再回到这里。</p>}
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
          <p>四道现出的题，查逻辑、代码、计算和听不听话。答错会标出错在哪一步。</p>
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
    [error, setError] = useState(''),
    [offline, setOffline] = useState('')
  const [mode, setMode] = useState<Mode>('both'),
    [effort, setEffort] = useState(''),
    [timeout, setTime] = useState(120)
  const [chosen, setChosen] = useState<string[]>([]),
    [selecting, setSelecting] = useState(false),
    [open, setOpen] = useState(''),
    [query, setQuery] = useState('')
  const req = useRef(0),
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
      setChosen((c) => c.filter((id) => list.some((a) => a.id === id && usable(a))))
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
      if (e.key === 'Escape' && innerWidth < 760) setOpen('')
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])
  useEffect(() => {
    const t = setInterval(sync, state.busy ? 700 : 5000)
    return () => clearInterval(t)
  }, [state.busy])

  async function post(path: string, body: object = {}) {
    setPending(path)
    setError('')
    req.current++
    try {
      const next = await api(path, body)
      req.current++
      accept(next)
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setPending('')
    }
  }

  const { busy, settings } = state
  const lock = busy || !!pending
  const { auto, choice } = settings
  const saveSettings = (next: Partial<Settings>) => post('settings', { ...settings, ...next })
  const saveChoice = (next: Partial<Choice>) => saveSettings({ choice: { ...choice, ...next } })

  const live = accounts.filter(usable)
  const model = new Map(live.map((a) => [a.id, modelOf(a, accounts, choice)]))
  const current = new Map(state.active.map((r) => [r.account, r]))
  const saved = state.history
    .filter((h) => !state.active.some((r) => r.id === h.id && !r.ended))
    .sort((a, b) => a.started - b.started)
  const runsOf = (a: Account) =>
    saved.filter((r) => r.account === a.id && r.model.id === model.get(a.id)?.id).slice(-8)
  const last = new Map(live.map((a) => [a.id, runsOf(a).at(-1)]))

  // Without a choice the pane follows the running account, then the one most worth a look.
  const kinds = new Map(live.map((a) => [a.id, last.get(a.id) && verdict(last.get(a.id)!).kind]))
  const running = state.active.find((r) => going(r) && r.attempts > 0)
  const worst = (['drop', 'unsure', 'fail', 'ok'] as const)
    .map((kind) => live.find((a) => kinds.get(a.id) === kind))
    .find(Boolean)
  const drops = live.filter((a) => kinds.get(a.id) === 'drop').length
  const tested = live.filter((a) => kinds.get(a.id)).length
  const done = state.active.filter((r) => r.ended).length
  const steps = state.active.flatMap((r) => (r.ended ? [1] : [complete(r) / r.tasks.length]))
  const overall = steps.length ? steps.reduce((a, b) => a + b, 0) / steps.length : 0

  const picked = live.filter((a) => chosen.includes(a.id))
  const targets = selecting ? picked : live
  const levelsOf = (list: Account[]) => {
    const sets = list.map((a) => model.get(a.id)!.efforts)
    return (sets[0] ?? []).filter((l) => sets.every((s) => s.includes(l)))
  }
  const levels = levelsOf(targets)
  const way = modes.find((m) => m.id === mode)!
  const needBank = !state.bank && mode !== 'ability'
  async function start(list: Account[]) {
    if (needBank && !(await post('bank'))) return
    const ok = await post('start', {
      targets: list.map((a) => ({ account: a.id, model: model.get(a.id)!.id })),
      mode,
      timeout,
      effort: levelsOf(list).includes(effort) ? effort : '',
    })
    if (!ok) return
    setChosen([])
    setSelecting(false)
    // One account stays in view. A batch lets the pane follow along.
    if (list.length > 1) setOpen('')
  }

  const search = query.trim().toLowerCase()
  const shown = accounts.filter((a) =>
    [a.providerName, a.name, model.get(a.id)?.id ?? ''].join(' ').toLowerCase().includes(search),
  )
  const groups = [...new Set(shown.map((a) => a.provider))].map((provider) => {
    const rows = shown.filter((a) => a.provider === provider)
    const all = accounts.filter((a) => a.provider === provider && usable(a))
    return {
      provider,
      name: rows[0].providerName,
      rows,
      ready: rows.filter(usable).map((a) => a.id),
      model: groupModel(provider, accounts, choice),
      models: [...new Set(all.flatMap((a) => a.models.map((m) => m.id)))],
    }
  })
  const toggle = (ids: string[], on: boolean) =>
    setChosen((c) => (on ? [...new Set([...c, ...ids])] : c.filter((x) => !ids.includes(x))))

  const detail = accounts.find((a) => a.id === (open || (busy ? running?.account : worst?.id)))
  const autoCount = auto.accounts.length
    ? live.filter((a) => auto.accounts.includes(a.id)).length
    : live.length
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
          title={state.bank ? '检查参考库更新' : '下载参考库，约 8 MB'}
          onClick={() => post(state.bank ? 'bank/update' : 'bank')}
        >
          <i className={state.bank ? 'ok' : ''} />
          {pending === 'bank'
            ? '正在下载参考库'
            : pending === 'bank/update'
              ? '正在更新参考库'
              : state.bank
                ? '参考库 ' + state.bank.slice(5, 10).replace('-', '/')
                : '参考库未下载'}
        </button>
        <AutoMenu
          auto={auto}
          count={autoCount}
          picks={picked.map((a) => a.id)}
          next={state.next}
          save={(next) => saveSettings({ auto: { ...auto, ...next } })}
        />
      </header>
      {busy ? (
        <section className="bar-card busy" aria-label="检测进度">
          <div>
            <i className="spin" aria-hidden />
            <div>
              <b>{running ? '正在检测 ' + nameOf(running.account) : '正在准备'}</b>
              <small>
                完成 {done} / {state.active.length}，可以离开这个页面，回来再看
              </small>
            </div>
            <button onClick={() => post('cancel')}>停止检测</button>
          </div>
          <span className="bar">
            <i style={{ width: overall * 100 + '%' }} />
          </span>
        </section>
      ) : (
        <section className="bar-card" aria-label="检测设置">
          <div>
            <Segments name="检测方式" value={mode} options={modes} onPick={setMode} />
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
            <button className="primary" disabled={lock || !targets.length} onClick={() => start(targets)}>
              {pending === 'bank'
                ? '正在下载参考库'
                : needBank
                  ? '下载参考库并检测'
                  : selecting
                    ? `检测选中的 ${picked.length} 个`
                    : '检测全部'}
            </button>
          </div>
          <div className="note">
            <span>{way.info}</span>
            <span>
              {targets.length > 0
                ? `${targets.length} 个账号，共 ${span(calls(mode), targets.length)} 次请求，用各账号自己的额度`
                : selecting && '在下面点选要测的账号'}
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
            <h2>{selecting ? `已选 ${picked.length} 个` : `${live.length} 个账号`}</h2>
            {!selecting && !busy && tested > 0 && (
              <small className={drops ? 'drop' : 'ok'}>{drops ? `${drops} 个疑似降了` : '没有发现降级'}</small>
            )}
            {!busy && live.length > 1 && (
              <button
                className="plain link"
                aria-pressed={selecting}
                onClick={() => {
                  setSelecting(!selecting)
                  setChosen([])
                }}
              >
                {selecting ? '取消' : '选择'}
              </button>
            )}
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
          {groups.map((g) => {
            const all = g.ready.every((id) => chosen.includes(id))
            return (
              <section key={g.provider} aria-label={g.name}>
                <div className="head">
                  <Mark name={g.name} />
                  <h3>{g.name}</h3>
                  {selecting && g.ready.length > 1 && (
                    <button className="plain link" onClick={() => toggle(g.ready, !all)}>
                      {all ? '全不选' : '全选'}
                    </button>
                  )}
                  {g.models.length > 0 && (
                    <ModelMenu
                      models={g.models}
                      value={g.model}
                      other=""
                      name={`${g.name} 检测模型 ${short(g.model)}`}
                      disabled={lock}
                      onPick={(id) => saveChoice({ group: { ...choice.group, [g.provider]: id } })}
                    />
                  )}
                </div>
                {g.rows.map((a) => {
                  const on = usable(a)
                  const runs = on ? runsOf(a) : []
                  const r = runs.at(-1)
                  const v = r && verdict(r)
                  const now = busy ? current.get(a.id) : undefined
                  const wait = going(now)
                  const run = wait && now!.attempts > 0
                  const label = wait
                    ? run
                      ? '检测中'
                      : '排队中'
                    : (v?.label ?? (on ? '还没测' : a.enabled ? '没有可测的模型' : '未启用'))
                  const why = wait
                    ? run && `完成 ${complete(now!)} / ${now!.tasks.length}`
                    : v?.why || (r && when(r.started))
                  const id = model.get(a.id)?.id
                  const pick = chosen.includes(a.id)
                  return (
                    <button
                      key={a.id}
                      className="row"
                      disabled={selecting && !on}
                      aria-label={`${a.name}，${label}，${selecting ? '选择' : '查看报告'}`}
                      aria-pressed={selecting ? pick : undefined}
                      aria-current={!selecting && a.id === detail?.id ? 'true' : undefined}
                      onClick={() => (selecting ? toggle([a.id], !pick) : setOpen(a.id))}
                    >
                      {selecting ? (
                        <span className="tick" aria-hidden>
                          {pick && <Check size={13} strokeWidth={3.2} />}
                        </span>
                      ) : run ? (
                        <i className="spin" aria-hidden />
                      ) : (
                        <Glyph kind={wait ? 'none' : (v?.kind ?? 'none')} />
                      )}
                      <span className="who">
                        <span>{a.name}</span>
                        <small>
                          <b className={wait ? (run ? 'live' : '') : v?.kind}>{label}</b>
                          {why && ' ' + why}
                          {id && id !== g.model && <span>单独用 {short(id)}</span>}
                        </small>
                      </span>
                      {on && <Trend runs={runs} />}
                    </button>
                  )
                })}
              </section>
            )
          })}
          {ready && search && !groups.length && <p className="note none">没有匹配的账号。</p>}
          {ready && !accounts.length && <p className="note none">在 Magpie 里启用一个账号，再回到这里。</p>}
        </nav>
        {!detail && <Welcome count={live.length} ready={ready} bank={!!state.bank} />}
        {detail && (
          <Detail
            key={detail.id}
            name={detail.name}
            usable={usable(detail)}
            model={model.get(detail.id)?.id ?? ''}
            models={detail.models.map((m) => m.id)}
            runs={usable(detail) ? runsOf(detail) : []}
            active={busy ? current.get(detail.id) : undefined}
            peers={[...state.active, ...saved].filter(
              (r, i, all) => r.account !== detail.id && all.findIndex((x) => x.id === r.id) === i,
            )}
            lock={lock}
            bank={state.bank}
            onModel={(id) => {
              const own = { ...choice.own }
              if (id === groupModel(detail.provider, accounts, choice)) delete own[detail.id]
              else own[detail.id] = id
              void saveChoice({ own })
            }}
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
