import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Account, Auto, Choice, Mode, Report, Settings, Snapshot } from '../src/schema'
import { calls, defaults, groupModel, modelOf, usable, verdict } from '../src/schema'
import { Bars, going, Menu, ModelMenu, modes, Segments, short, span, Trend, when } from './parts'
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
  save,
}: {
  auto: Auto
  count: number
  picks: string[]
  save: (next: Partial<Auto>) => void
}) {
  const some = picks.length || auto.accounts.length
  const daily = (count * 24) / auto.hours
  return (
    <Menu
      label={auto.on ? `每 ${auto.hours} 小时自动测` : '自动检测'}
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
          {!some && <p className="note">只测一部分时，先在列表里勾选账号。</p>}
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
          <p className="note foot">每天约 {span(calls(auto.mode), daily)} 次请求。Magpie 开着时才会运行。</p>
        </>
      )}
    </Menu>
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
      if (e.key === 'Escape') setOpen('')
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

  // Headline: the answer first, then the counts behind it.
  const tally = { drop: 0, ok: 0, plain: 0, unsure: 0, fail: 0, none: 0 }
  for (const r of last.values()) {
    const v = r && verdict(r)
    tally[!v ? 'none' : v.kind === 'ok' && !r.rank ? 'plain' : v.kind]++
  }
  const tested = live.length - tally.none
  const words = [
    [tally.ok, '个没降'],
    [tally.plain, '个答题正常'],
    [tally.unsure, '个拿不准'],
    [tally.fail, '个没测成'],
    [tally.none, '个还没测'],
  ]
    .filter(([n]) => n)
    .map(([n, text]) => n + ' ' + text)
    .join('，')
  const done = state.active.filter((r) => r.ended).length
  let title = '看看你的账号降了没'
  let subtitle = `已从 Magpie 读到 ${live.length} 个可用账号，还没有检测过。`
  if (busy) {
    title = state.active.length ? `正在检测，完成 ${done} / ${state.active.length}` : '正在准备'
    subtitle = '账号逐个检测，可以离开这个页面，回来再看。'
  } else if (tested) {
    title = tally.drop
      ? `${tally.drop} 个账号疑似降了`
      : tally.ok === live.length
        ? `${live.length} 个账号都没降`
        : '没有发现降级'
    subtitle = words && words + '。'
  } else if (!live.length) {
    title = ready ? '没有可检测的账号' : '正在读取账号'
    subtitle = ready ? '在 Magpie 里启用一个账号，再回到这里。' : ''
  }
  if (!busy && state.next) subtitle += `下次自动检测 ${when(state.next)}。`

  const picked = live.filter((a) => chosen.includes(a.id))
  const targets = picked.length ? picked : live
  const levelsOf = (list: Account[]) => {
    const sets = list.map((a) => model.get(a.id)!.efforts)
    return (sets[0] ?? []).filter((l) => sets.every((s) => s.includes(l)))
  }
  const levels = levelsOf(targets)
  const needBank = !state.bank && mode !== 'ability'
  async function start(list: Account[]) {
    if (needBank && !(await post('bank'))) return
    const ok = await post('start', {
      targets: list.map((a) => ({ account: a.id, model: model.get(a.id)!.id })),
      mode,
      timeout,
      effort: levelsOf(list).includes(effort) ? effort : '',
    })
    if (ok) setChosen([])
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

  const detail = accounts.find((a) => a.id === open)
  const autoCount = auto.accounts.length
    ? live.filter((a) => auto.accounts.includes(a.id)).length
    : live.length
  const warning = error || state.issue || offline
  const name = modes.find((m) => m.id === mode)!.name

  return (
    <main className={detail ? 'split' : ''}>
      <header className="top">
        <div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
        <div className="actions">
          <div className="flex">
            {busy ? (
              <button onClick={() => post('cancel')}>停止检测</button>
            ) : (
              <>
                {picked.length > 0 && (
                  <button className="plain" onClick={() => setChosen([])}>
                    取消选择
                  </button>
                )}
                <AutoMenu
                  auto={auto}
                  count={autoCount}
                  picks={picked.map((a) => a.id)}
                  save={(next) => saveSettings({ auto: { ...auto, ...next } })}
                />
                <Menu label={name} name={'检测方式 ' + name} className="ways">
                  {() => (
                    <>
                      {modes.map((m) => (
                        <button
                          key={m.id}
                          className="way"
                          aria-pressed={m.id === mode}
                          onClick={() => setMode(m.id)}
                        >
                          <i />
                          <b>{m.name}</b>
                          <small>每个账号 {span(calls(m.id))} 次请求</small>
                          <small>{m.info}</small>
                        </button>
                      ))}
                      <div className="more">
                        <div className="line">
                          推理档位
                          <Segments
                            name="推理档位"
                            value={levels.includes(effort) ? effort : ''}
                            options={[{ id: '', name: '默认' }, ...levels.map((id) => ({ id, name: id }))]}
                            onPick={setEffort}
                          />
                        </div>
                        <label className="line">
                          等待首个答案
                          <span>
                            <input
                              type="number"
                              min={10}
                              max={600}
                              value={timeout || ''}
                              onChange={(e) => setTime(+e.target.value)}
                            />{' '}
                            秒
                          </span>
                        </label>
                        <div className="line">
                          指纹参考库
                          <span className="dim">
                            {state.bank ? '已就绪，' + state.bank.slice(0, 10) : '首次检测时自动下载'}
                            {state.bank && (
                              <button disabled={lock} onClick={() => post('bank/update')}>
                                {pending === 'bank/update' ? '正在更新' : '更新'}
                              </button>
                            )}
                          </span>
                        </div>
                      </div>
                    </>
                  )}
                </Menu>
                <button className="primary" disabled={lock || !targets.length} onClick={() => start(targets)}>
                  {pending === 'bank'
                    ? '正在下载参考库'
                    : needBank
                      ? '下载参考库并检测'
                      : picked.length
                        ? `检测选中的 ${picked.length} 个`
                        : '检测全部'}
                </button>
              </>
            )}
          </div>
          <small>
            {busy
              ? '停止后，已完成的结果会保留'
              : targets.length > 0 &&
                `${targets.length} 个账号共 ${span(calls(mode), targets.length)} 次请求，用各账号自己的额度`}
          </small>
        </div>
      </header>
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
        <div className="groups">
          {accounts.length > 10 && (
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
                <h2>{g.name}</h2>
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
                {g.ready.length > 1 && (
                  <button
                    className="plain push"
                    disabled={busy}
                    onClick={() => toggle(g.ready, !g.ready.every((id) => chosen.includes(id)))}
                  >
                    {g.ready.every((id) => chosen.includes(id)) ? '取消这一组' : '选这一组'}
                  </button>
                )}
              </div>
              <div className="rows">
                {g.rows.map((a) => {
                  const on = usable(a)
                  const runs = on ? runsOf(a) : []
                  const r = runs.at(-1)
                  const v = r && verdict(r)
                  const now = current.get(a.id)
                  const label = v?.label ?? (on ? '还没测' : a.enabled ? '没有可测的模型' : '未启用')
                  const id = model.get(a.id)?.id
                  return (
                    <div key={a.id} className={'row' + (a.id === open ? ' open' : '')}>
                      <label>
                        <input
                          type="checkbox"
                          aria-label={'选择 ' + a.name}
                          disabled={busy || !on}
                          checked={chosen.includes(a.id)}
                          onChange={(e) => toggle([a.id], e.target.checked)}
                        />
                      </label>
                      <button
                        aria-label={`${a.name}，${label}，查看报告`}
                        aria-expanded={a.id === open}
                        onClick={() => setOpen(a.id === open ? '' : a.id)}
                      >
                        <span className="who">
                          {a.name}
                          {id && id !== g.model && <small>单独用 {short(id)}</small>}
                        </span>
                        {busy && now && going(now) ? (
                          <span className="step">
                            <Bars r={now} />
                            {now.attempts ? '检测中' : '排队中'}
                          </span>
                        ) : (
                          <span className="say">
                            <b className={v?.kind}>{label}</b>
                            {v?.why && <span>{v.why}</span>}
                          </span>
                        )}
                        <Trend runs={runs} />
                        <small className="at">{r && !(busy && now && going(now)) && when(r.started)}</small>
                      </button>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
          {ready && search && !groups.length && <p className="dim">没有匹配的账号。</p>}
        </div>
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
