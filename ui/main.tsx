import React, { useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  SlidersHorizontal,
  RefreshCw,
  X,
  History,
  ChevronRight,
  Search,
  Square,
  Database,
  LoaderCircle,
  ArrowUpRight,
  ShieldCheck,
  ArrowLeft,
} from 'lucide-react'
import type { Account, Mode, Snapshot, Report, Target } from '../src/schema'
import { countCalls, ability, complete } from '../src/schema'
import { modes, modeInfo, pct, seconds, short, stamp, avg, Badge, Result, Sample } from './Report'
import { Workbench } from './Workbench'
import './theme'
import './style.css'
import './workbench.css'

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
function Detail({
  r,
  old,
  close,
  retry,
}: {
  r: Report
  old?: Report
  close: () => void
  retry?: (index: number) => void
}) {
  const rank = r.rank
  return (
    <div className="overlay" onClick={close}>
      <section className="drawer" role="dialog" aria-label="检测报告" onClick={(e) => e.stopPropagation()}>
        <div className="flex">
          <button className="plain" onClick={close}>
            <ArrowLeft />
            返回
          </button>
          <span className="push dim">{stamp(r.started)}</span>
          <Badge r={r} />
        </div>
        <h2>{r.name}</h2>
        <p>
          {r.model.id} · {r.model.api} · {r.effort || '默认推理'}{' '}
        </p>
        <div className="summary">
          <div>
            <small>完成请求</small>
            <strong>
              {complete(r)} / {r.tasks.length}
            </strong>
          </div>
          <div>
            <small>平均首段文本</small>
            <strong>{seconds(avg(r))}</strong>
          </div>
          <div>
            <small>累计请求</small>
            <strong>{r.attempts} 次</strong>
          </div>
        </div>
        {old && (
          <p className="meta">
            上次同配置 · {stamp(old.started)}　首段文本 {seconds(avg(old))}　{old.rank?.top || ''}{' '}
            {ability(old) ? ability(old)!.filter((g) => g.pass).length + '/4 题' : ''}
          </p>
        )}
        {r.scoreError && <p className="red">{r.scoreError}</p>}
        {rank && (
          <div className="rank">
            <div className="flex">
              <b>
                {
                  {
                    match: '指纹一致',
                    different: '候选与声明不同',
                    partial: '初步排名',
                    unknown: '证据不足',
                  }[rank.status]
                }{' '}
                · {rank.used}/3
              </b>
              <small className="push">参考库 {r.bank?.slice(0, 10)}</small>
            </div>
            {rank.candidates.map((c, i) => (
              <div key={c.name} className="flex">
                <small>0{i + 1}</small>
                <span>{c.name}</span>
                <code className="push">{c.score?.toFixed(3)}</code>
              </div>
            ))}
            <small>
              右侧为排名分。首位库内概率 {pct(rank.probability)}。
              {rank.used < 3 ? '需三份有效样本才能校准。' : '候选仅限参考库，不能证明模型身份。'}
            </small>
          </div>
        )}
        {r.tasks.map((t, i) => (
          <Sample
            key={i}
            t={t}
            i={i}
            retry={retry && ['error', 'cancelled'].includes(t.status) ? () => retry(i) : undefined}
          />
        ))}
      </section>
    </div>
  )
}

function App() {
  const [entries, setEntries] = useState<Account[]>([])
  const [state, setState] = useState<Snapshot>({ active: [], history: [], busy: false, bank: '' })
  const [loading, setLoading] = useState(true),
    [pending, setPending] = useState(false),
    [error, setError] = useState('')
  const [tab, setTab] = useState('检测'),
    [mode, setMode] = useState<Mode>('both')
  const [models, setModels] = useState<Record<string, string>>({}),
    [chosen, setChosen] = useState<string[]>([])
  const [timeout, setTime] = useState(120),
    [effort, setEffort] = useState(''),
    [settings, showSettings] = useState(false)
  const [filter, setFilter] = useState(''),
    [query, setQuery] = useState(''),
    [report, setReport] = useState('')
  const lock = state.busy || pending
  const req = useRef(0)
  async function sync() {
    const id = ++req.current
    try {
      const next = await api('state')
      if (id === req.current) setState(next)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  async function refresh() {
    setLoading(true)
    setError('')
    try {
      const data: Account[] = await api('accounts')
      setEntries(data)
      setModels((m) =>
        Object.fromEntries(
          data.map((a) => [a.id, a.models.find((x) => x.id === m[a.id])?.id || a.models[0]?.id || '']),
        ),
      )
      setChosen((c) => c.filter((id) => data.some((a) => a.id === id && a.enabled && a.models.length)))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    void refresh()
    void sync()
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setReport('')
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])
  useEffect(() => {
    const t = setInterval(sync, state.busy ? 700 : 7000)
    return () => clearInterval(t)
  }, [state.busy])
  async function post(path: string, body: object = {}) {
    setPending(true)
    setError('')
    req.current++
    try {
      const next = await api(path, body)
      req.current++
      setState(next)
      if (tab !== '检测' && path === 'start' && next.active.length === 1) setReport(next.active[0].id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPending(false)
    }
  }
  const targets: Target[] = chosen.map((account) => ({ account, model: models[account] }))
  const names = new Map(entries.map((a) => [a.id, a.name]))
  const accountName = (r: Report) => names.get(r.account) ?? r.name
  const combined = [...state.active, ...state.history.filter((h) => !state.active.some((a) => a.id === h.id))]
  const detail = combined.find((r) => r.id === report)
  const selectedModels = entries
    .filter((a) => chosen.includes(a.id))
    .map((a) => a.models.find((m) => m.id === models[a.id]))
  const levels =
    selectedModels[0]?.efforts.filter((l) => selectedModels.every((m) => m?.efforts.includes(l))) || []
  const effective = levels.includes(effort) ? effort : ''
  const visible = entries.filter(
    (a) =>
      (!filter || filter === a.provider) &&
      [a.provider, a.name, models[a.id]].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const available = visible.filter((a) => a.enabled && a.models.length)
  const all = available.length > 0 && available.every((a) => chosen.includes(a.id))
  function toggle(ids: string[], on: boolean) {
    setChosen((c) => (on ? [...new Set([...c, ...ids])] : c.filter((x) => !ids.includes(x))))
  }
  const old =
    detail &&
    state.history.find(
      (h) =>
        h.id !== detail.id &&
        h.started < detail.started &&
        h.account === detail.account &&
        h.model.id === detail.model.id &&
        h.mode === detail.mode &&
        h.effort === detail.effort &&
        h.bank === detail.bank,
    )
  const needBank = !state.bank && mode !== 'ability'
  const done = state.active.filter((x) => x.ended).length
  const monitoring = tab === '账号看板'
  const calls = chosen.length * countCalls(mode)
  const warning = error || state.issue
  return (
    <>
      <main className="wrap">
        <header className="flex">
          {window === window.parent && <h1>降了么</h1>}
          <nav className="seg">
            {['检测', '账号看板', '历史记录'].map((t) => (
              <button aria-pressed={tab === t} key={t} onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </nav>
          <span className="push bank">
            <Database />
            {state.bank ? '参考库 ' + state.bank.slice(0, 10) : '参考库未加载'}
          </span>
        </header>
        {warning && !detail && <div className="alert">{warning}</div>}
        <div hidden={tab !== '检测'}>
          <Workbench
            entries={entries}
            state={state}
            lock={lock}
            loading={loading}
            refresh={refresh}
            post={post}
            mode={mode}
            setMode={setMode}
            showReport={setReport}
          />
        </div>
        {tab === '检测' ? null : monitoring ? (
          <>
            <section className="panel options">
              <div className="flex modes">
                <div className="seg">
                  {modeInfo.map(({ id }) => (
                    <button key={id} aria-pressed={mode === id} disabled={lock} onClick={() => setMode(id)}>
                      {modes[id]}
                    </button>
                  ))}
                </div>
                <small>{modeInfo.find((m) => m.id === mode)?.info}</small>
                <button
                  className="push"
                  disabled={lock}
                  aria-expanded={settings}
                  onClick={() => showSettings(!settings)}
                >
                  <SlidersHorizontal />
                  检测设置
                </button>
              </div>
              {settings && (
                <section className="config flex">
                  <label>
                    首个有效数字或答案时限{' '}
                    <input
                      type="number"
                      min={10}
                      max={600}
                      step={1}
                      value={timeout || ''}
                      onChange={(e) => setTime(+e.target.value)}
                      disabled={lock}
                    />{' '}
                    秒
                  </label>
                  <label>
                    推理档位{' '}
                    <select value={effective} onChange={(e) => setEffort(e.target.value)} disabled={lock}>
                      <option value="">模型默认</option>
                      {levels.map((l) => (
                        <option key={l}>{l}</option>
                      ))}
                    </select>
                  </label>
                  <small>档位取所选模型的交集。连续 30 秒无进展会停止该样本。单次选择最多 50 个账号。</small>
                </section>
              )}
            </section>
            {needBank && !loading && (
              <div className="alert flex">
                指纹检测需要下载 Dubias 公共参考库，能力测验可独立运行。
                <button className="push" disabled={lock} onClick={() => post('bank')}>
                  下载参考库
                </button>
              </div>
            )}
            <section className="panel">
              <div className="tools flex">
                <h2>账号</h2>
                <span className="count">{available.length} 个可用</span>
                <select
                  className="push"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  aria-label="筛选供应商"
                >
                  <option value="">全部供应商</option>
                  {[...new Set(entries.map((a) => a.provider))].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
                <div className="search">
                  <Search />
                  <input
                    value={query}
                    placeholder="搜索账号或模型"
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                <button aria-label="刷新账号" title="刷新账号" disabled={lock || loading} onClick={refresh}>
                  <RefreshCw className={loading ? 'spin' : ''} />
                </button>
              </div>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          aria-label="全选可见账号"
                          disabled={lock || !available.length}
                          checked={all}
                          onChange={() =>
                            toggle(
                              available.map((a) => a.id),
                              !all,
                            )
                          }
                        />
                      </th>
                      <th>账号 / 供应商</th>
                      <th>检测模型</th>
                      <th>最近结果</th>
                      <th>首段文本</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((a) => {
                      const r = combined.find((x) => x.account === a.id && x.model.id === models[a.id])
                      const checked = chosen.includes(a.id)
                      return (
                        <tr key={a.id} className={checked ? 'checked' : ''}>
                          <td>
                            <input
                              type="checkbox"
                              id={'account-' + a.id}
                              aria-label={a.name}
                              disabled={lock || !a.enabled || !a.models.length}
                              checked={checked}
                              onChange={() => toggle([a.id], !checked)}
                            />
                          </td>
                          <td>
                            <label className="alias" htmlFor={'account-' + a.id}>
                              <b title={a.name}>{a.name}</b>
                              <small>{a.provider}</small>
                            </label>
                          </td>
                          <td>
                            <select
                              aria-label={'检测模型 ' + a.name}
                              disabled={lock || !a.enabled}
                              value={models[a.id]}
                              onChange={(e) => setModels({ ...models, [a.id]: e.target.value })}
                            >
                              {a.models.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {short(m.id)}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            {!a.enabled ? (
                              <small>未启用</small>
                            ) : !a.models.length ? (
                              <small>无可用模型</small>
                            ) : r ? (
                              <button className="plain" onClick={() => setReport(r.id)}>
                                <Result r={r} />
                              </button>
                            ) : (
                              <Badge />
                            )}
                          </td>
                          <td className="dim">{r ? seconds(avg(r)) : '—'}</td>
                          <td>
                            {r && (
                              <button className="plain" aria-label="查看报告" onClick={() => setReport(r.id)}>
                                <ChevronRight />
                              </button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {!visible.length && (
                <div className="empty">
                  {loading
                    ? '正在读取 Magpie 账号…'
                    : entries.length
                      ? '没有符合条件的账号'
                      : '暂无账号，请检查 Magpie 连接。'}
                </div>
              )}
            </section>
            <div className="foot flex">
              {state.busy ? (
                <>
                  <LoaderCircle className="spin" />
                  <b>
                    已完成 {done} / {state.active.length} 个账号
                  </b>
                  <button
                    className="plain"
                    onClick={() => setReport(state.active.find((x) => !x.ended)?.id || '')}
                  >
                    查看进度
                    <ArrowUpRight />
                  </button>
                </>
              ) : (
                <>
                  <span>
                    已选 <b>{chosen.length}</b> 个账号
                  </span>
                  <span className="dim">预计 {calls} 次请求</span>
                  {chosen.length > 0 && (
                    <button className="plain" onClick={() => setChosen([])}>
                      清空
                    </button>
                  )}
                </>
              )}
              {state.busy ? (
                <button className="push" onClick={() => post('cancel')}>
                  <Square />
                  取消检测
                </button>
              ) : (
                <button
                  className="primary push"
                  disabled={
                    pending ||
                    loading ||
                    !chosen.length ||
                    needBank ||
                    chosen.length > 50 ||
                    timeout < 10 ||
                    timeout > 600
                  }
                  onClick={() => post('start', { targets, mode, timeout, effort: effective })}
                >
                  开始检测
                </button>
              )}
            </div>
            <div className="note">
              <ShieldCheck />
              按账号定向请求，消耗对应额度。结果由本机分析，不改变日常路由。
            </div>
          </>
        ) : (
          <>
            <p className="hint">仅保存在本机，显示最近 60 份账号报告。</p>
            <section className="panel">
              {!state.history.length ? (
                <div className="empty">
                  <History />
                  <h2>还没有检测记录</h2>
                  <p>完成检测后，可在这里查看每个账号的报告。</p>
                  <button onClick={() => setTab('检测')}>去检测</button>
                </div>
              ) : (
                state.history.map((r) => (
                  <button className="history" key={r.id} onClick={() => setReport(r.id)}>
                    <div>
                      <b>{accountName(r)}</b>
                      <small>
                        {r.model.id} · {modes[r.mode]}
                      </small>
                    </div>
                    <small className="push">{stamp(r.started)}</small>
                    <Result r={r} />
                    <ChevronRight />
                  </button>
                ))
              )}
            </section>
          </>
        )}
      </main>
      {detail && (
        <Detail
          r={{ ...detail, name: accountName(detail) }}
          old={old}
          close={() => setReport('')}
          retry={!lock ? (index) => post('start', { retry: { id: detail.id, index } }) : undefined}
        />
      )}
      {detail && warning && (
        <button className="toast" onClick={() => setError('')}>
          {warning}
          <X />
        </button>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
