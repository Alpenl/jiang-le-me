import React, { useState } from 'react'
import { RefreshCw, ChevronRight, LoaderCircle, Square } from 'lucide-react'
import {
  ability,
  complete,
  countCalls,
  type Mode,
  type Account,
  type Snapshot,
  type Report,
} from '../src/schema'
import { Badge, Sample, modes, modeInfo, stamp, seconds, short, pct } from './Report'

type Props = {
  entries: Account[]
  state: Snapshot
  lock: boolean
  loading: boolean
  refresh: () => void
  post: (path: string, body?: object) => Promise<void>
  mode: Mode
  setMode: (v: Mode) => void
  showReport: (id: string) => void
}

export function Workbench({
  entries,
  state,
  lock,
  loading,
  refresh,
  post,
  mode,
  setMode,
  showReport,
}: Props) {
  const [provider, selectProvider] = useState('')
  const [model, selectModel] = useState('')
  const [batch, setBatch] = useState(false)
  const [single, setSingle] = useState('')
  const [picks, setPicks] = useState<string[]>([])
  const [effort, setEffort] = useState('')
  const [timeout, setTime] = useState(120)
  const [view, setView] = useState('')
  const available = entries.filter((a) => a.enabled && a.models.length)
  const providers = [...new Set(available.map((a) => a.provider))]
  const current = providers.includes(provider) ? provider : providers[0]
  const group = available.filter((a) => a.provider === current)
  const models = [...new Map(group.flatMap((a) => a.models.map((m) => [m.id, m] as const))).values()]
  const selected = models.find((m) => m.id === model) || models[0]
  const accounts = group.filter((a) => a.models.some((m) => m.id === selected?.id))
  const one = accounts.find((a) => a.id === single) || accounts[0]
  const chosen = batch ? accounts.filter((a) => picks.includes(a.id)) : one ? [one] : []
  const targets = chosen.map((a) => ({ account: a.id, model: selected.id }))
  const levels =
    selected?.efforts.filter((l) =>
      chosen.every((a) => a.models.find((m) => m.id === selected.id)?.efforts.includes(l)),
    ) || []
  const tier = levels.includes(effort) ? effort : ''
  const calls = countCalls(mode) * targets.length
  const noBank = !state.bank && mode !== 'ability'
  const invalid = !Number.isInteger(timeout) || timeout < 10 || timeout > 600
  const reset = () => {
    setBatch(false)
    setPicks([])
    setSingle('')
    setView('')
    setEffort('')
  }
  const all = () => {
    setBatch(true)
    setPicks(accounts.map((a) => a.id))
    setView('')
  }
  const name = (r: Report) => entries.find((a) => a.id === r.account)?.name || r.name
  const reports = state.busy
    ? state.active
    : chosen.flatMap((a) => {
        const r = [...state.active, ...state.history].find(
          (x) => x.account === a.id && x.model.id === selected.id,
        )
        return r ? [r] : []
      })
  const active =
    reports.find((x) => x.id === view) ||
    reports.find((r) => r.tasks.some((t) => t.status === 'running')) ||
    reports[0]
  const start = () => {
    setView('')
    void post('start', { targets, mode, effort: tier, timeout })
  }
  return (
    <div className="bench">
      <div className="linehead flex">
        <h2>选择检测目标</h2>
        <button className="push small" disabled={lock || loading} onClick={refresh}>
          <RefreshCw className={loading ? 'spin' : ''} />
          刷新列表
        </button>
      </div>
      {selected ? (
        <section className="panel target">
          <div className="sources">
            <label>
              供应商
              <select
                disabled={lock}
                value={current}
                onChange={(e) => {
                  selectProvider(e.target.value)
                  selectModel('')
                  reset()
                }}
              >
                {providers.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <label>
              检测模型
              <select
                disabled={lock}
                value={selected.id}
                onChange={(e) => {
                  selectModel(e.target.value)
                  reset()
                }}
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title || short(m.id)}
                    {m.title && models.some((other) => other.id !== m.id && other.title === m.title)
                      ? '  ·  ' + short(m.id)
                      : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="meta modelmeta">
            <code>{selected.id}</code>
            <span>
              {
                { responses: 'Responses', messages: 'Messages', chat_completions: 'Chat Completions' }[
                  selected.api
                ]
              }
            </span>
            {!!levels.length && <span>推理档位 {levels.join(' / ')}</span>}
          </div>
          <section className="pick">
            <div className="flex pickhead">
              <b>检测账号</b>
              <small>{accounts.length} 个可用</small>
              <div className="push seg">
                {['单账号', '多账号批量'].map((v, i) => (
                  <button
                    key={v}
                    aria-pressed={batch === !!i}
                    disabled={lock}
                    onClick={() => {
                      if (batch === !!i) return
                      if (i) all()
                      else {
                        setBatch(false)
                        setView('')
                      }
                    }}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
            {batch ? (
              <>
                <div className="flex batchlinks">
                  <button className="plain" disabled={lock} onClick={all}>
                    全选可用账号
                  </button>
                  <button className="plain" disabled={lock} onClick={() => setPicks([])}>
                    清空
                  </button>
                  <small className="push">
                    已选 {chosen.length} / {accounts.length}
                  </small>
                </div>
                <div className="checklist">
                  {accounts.map((a) => (
                    <label key={a.id}>
                      <input
                        type="checkbox"
                        checked={picks.includes(a.id)}
                        disabled={lock}
                        onChange={(e) =>
                          setPicks(e.target.checked ? [...picks, a.id] : picks.filter((id) => id !== a.id))
                        }
                      />
                      {a.name}
                    </label>
                  ))}
                </div>
              </>
            ) : (
              <div className="flex one">
                <select
                  aria-label="检测账号"
                  disabled={lock}
                  value={one.id}
                  onChange={(e) => {
                    setSingle(e.target.value)
                    setView('')
                  }}
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                {accounts.length > 1 && (
                  <button className="plain" onClick={all} disabled={lock}>
                    选中全部 {accounts.length} 个账号
                  </button>
                )}
              </div>
            )}
          </section>
          <div className="flex actions">
            {state.busy ? (
              <button onClick={() => post('cancel')} disabled={loading}>
                <Square />
                取消检测
              </button>
            ) : (
              <button
                className="primary"
                disabled={lock || loading || !calls || targets.length > 50 || noBank || invalid}
                onClick={start}
              >
                {batch ? '开始批量检测' : '开始检测'}
              </button>
            )}
            <div className="seg">
              {modeInfo.map((m) => (
                <button
                  key={m.id}
                  aria-pressed={mode === m.id}
                  disabled={lock}
                  title={m.info}
                  onClick={() => setMode(m.id)}
                >
                  {modes[m.id]}
                </button>
              ))}
            </div>
            <small className="push">
              {state.busy
                ? '已完成 ' +
                  state.active.filter((r) => r.ended).length +
                  ' / ' +
                  state.active.length +
                  ' 个账号'
                : targets.length > 50
                  ? '一次最多选择 50 个账号'
                  : targets.length + ' 个账号 · 预计 ' + calls + ' 次请求'}
            </small>
          </div>
          <div className="flex info">
            <details>
              <summary>
                高级选项 · {tier || '默认推理'} · {timeout || 0} 秒
              </summary>
              <div className="flex tweaks">
                <label>
                  推理档位{' '}
                  <select value={tier} onChange={(e) => setEffort(e.target.value)} disabled={lock}>
                    <option value="">模型默认</option>
                    {levels.map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </select>
                </label>
                <label>
                  首个有效数字或答案{' '}
                  <input
                    type="number"
                    min={10}
                    max={600}
                    value={timeout || ''}
                    disabled={lock}
                    onChange={(e) => setTime(+e.target.value)}
                  />{' '}
                  秒
                </label>
              </div>
              <small className={invalid ? 'red' : ''}>
                可设 10 至 600 秒。开始输出后，连续 30 秒无进展将停止该样本。
              </small>
            </details>
            <small className="push">{modeInfo.find((m) => m.id === mode)?.info}，消耗对应账号额度</small>
          </div>
          {noBank && (
            <div className="flex missing">
              模型指纹需要 Dubias 参考库。
              <button disabled={lock} onClick={() => post('bank')}>
                下载参考库
              </button>
            </div>
          )}
        </section>
      ) : (
        <div className="panel empty">
          {loading ? '正在读取 Magpie 账号…' : '暂无可用模型，请先在 Magpie 启用账号。'}
        </div>
      )}
      {reports.length > 1 && (
        <>
          <div className="flex linehead">
            <h2>{state.busy ? '批量检测进度' : '账号最近结果'}</h2>
            <small className="push">选择账号查看样本</small>
          </div>
          <section className="panel">
            {reports.map((r) => (
              <button
                key={r.id}
                className="rowResult flex"
                aria-pressed={active.id === r.id}
                onClick={() => setView(r.id)}
              >
                <b>{name(r)}</b>
                <small>{short(r.model.id)}</small>
                <small className="push">
                  {complete(r)} / {r.tasks.length} 完成
                </small>
                <Badge r={r} />
                <ChevronRight />
              </button>
            ))}
          </section>
        </>
      )}
      {active && (
        <Overview
          key={active.id}
          r={active}
          name={name(active)}
          lock={lock}
          open={() => showReport(active.id)}
          retry={(index) => {
            setView('')
            void post('start', { retry: { id: active.id, index } })
          }}
        />
      )}
    </div>
  )
}
function Overview({
  r,
  name,
  lock,
  open,
  retry,
}: {
  r: Report
  name: string
  lock: boolean
  open: () => void
  retry: (i: number) => void
}) {
  const rank = r.rank,
    grades = ability(r)
  const samples = r.tasks.filter((t) => t.kind === 'fingerprint')
  const quiz = r.tasks.find((t) => t.kind === 'ability')
  const passed = grades?.filter((g) => g.pass).length
  const elapsed = r.tasks.every((t) => t.status === 'queued')
    ? undefined
    : (r.ended || Date.now()) - r.started
  return (
    <>
      <div className="linehead flex">
        <h2>{r.ended ? '最近一次检测' : '样本进度'}</h2>
        {!r.ended && <LoaderCircle className="spin" />}
        <small>
          {stamp(r.started)} · {modes[r.mode]}
        </small>
        <button className="small push" onClick={open}>
          完整报告
          <ChevronRight />
        </button>
      </div>
      <div className="flex context">
        <b>{name}</b>
        <span>{r.model.id}</span>
        <span>{r.effort || '默认推理'}</span>
        <small className="push">{seconds(elapsed)}</small>
        <Badge r={r} />
      </div>
      <div className="tiles">
        {r.tasks.map((t, i) => (
          <Sample
            compact
            key={i}
            t={t}
            i={i}
            retry={!lock && ['error', 'cancelled'].includes(t.status) ? () => retry(i) : undefined}
          />
        ))}
      </div>
      {(rank || grades || r.ended || r.scoreError) && (
        <>
          <div className="linehead flex">
            <h2>检测结论</h2>
            <small className="push">
              {complete(r)} / {r.tasks.length} 个请求完成
            </small>
          </div>
          <section className="panel verdict">
            {!!samples.length && (
              <section>
                <div className="flex">
                  <b>模型指纹</b>
                  <small className="push">{rank?.used || 0} / 3 份有效样本</small>
                </div>
                <strong className={rank?.status === 'match' ? 'positive' : 'warn'}>
                  {r.scoreError ||
                    (rank
                      ? {
                          match: '与声明模型一致',
                          different: '首位候选与声明模型不同',
                          partial: '初步排名',
                          unknown: '证据不足',
                        }[rank.status]
                      : '暂无有效排名')}
                </strong>
                {rank?.top && <p>首位候选　{rank.top}</p>}
                {rank && (
                  <small>
                    {rank.probability != null ? '库内概率 ' + pct(rank.probability) : '暂未校准'} ·
                    仅比较参考库中的模型
                  </small>
                )}
                {rank && rank.candidates.length > 0 && (
                  <details>
                    <summary>候选模型排名</summary>
                    {rank.candidates.map((c, i) => (
                      <div className="flex candidate" key={c.name}>
                        <span>
                          {i + 1}　{c.name}
                        </span>
                        <code className="push">{c.score?.toFixed(3)}</code>
                      </div>
                    ))}
                  </details>
                )}
              </section>
            )}
            {quiz && (
              <section>
                <div className="flex">
                  <b>能力测验</b>
                  <small className="push">动态生成 · 4 题</small>
                </div>
                <strong className={passed === 4 ? 'positive' : 'warn'}>
                  {grades
                    ? '答对 ' + passed + ' / 4 题'
                    : quiz.status === 'running'
                      ? '答题中'
                      : quiz.status === 'queued'
                        ? '等待检测'
                        : '未取得有效答案'}
                </strong>
                <div className="grades">
                  {grades?.map((g) => (
                    <span className={g.pass ? 'positive' : 'red'} key={g.name}>
                      {g.pass ? '✓' : '×'} {g.name}
                    </span>
                  ))}
                </div>
                {grades && (
                  <button className="plain quizReview" onClick={open}>
                    查看题目与答案 <ChevronRight />
                  </button>
                )}
              </section>
            )}
          </section>
        </>
      )}
    </>
  )
}
