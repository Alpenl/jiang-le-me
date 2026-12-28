import React, { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { ability, failed, normalize, verdict, type Report, type Task } from '../src/schema'
import { Bar, explain, fraction, going, ModelMenu, part, seconds, short, when } from './parts'

const LEVEL = { ok: 18, fail: 18, unsure: 44, drop: 72 }
const percent = (n: number) => (n < 0.01 ? '<1%' : n > 0.99 ? '>99%' : Math.round(n * 100) + '%')

function Chart({ runs, at, onPick }: { runs: Report[]; at: number; onPick: (i: number) => void }) {
  const x = (i: number) => (runs.length < 2 ? 50 : 3 + (i * 94) / (runs.length - 1))
  const kinds = runs.map(verdict)
  return (
    <div className="chart">
      <div className="axis">
        <span>没降</span>
        <span>降了</span>
      </div>
      <div className="plot">
        <svg aria-hidden width="100%" height="92" viewBox="0 0 100 92" preserveAspectRatio="none">
          <path className="base" d="M0 18H100" />
          <polyline points={kinds.map((v, i) => x(i) + ',' + LEVEL[v.kind]).join(' ')} />
        </svg>
        {runs.map((r, i) => {
          const label = when(r.started) + ' ' + kinds[i].label
          return (
            <button
              key={r.id}
              title={label}
              aria-label={label}
              aria-pressed={i === at}
              style={{ left: x(i) + '%', top: LEVEL[kinds[i].kind] }}
              onClick={() => onPick(i)}
            >
              <i className={kinds[i].kind} />
            </button>
          )
        })}
      </div>
      <div className="range">
        <span>{runs.length > 1 && when(runs[0].started)}</span>
        <span>{when(runs[runs.length - 1].started)}</span>
      </div>
    </div>
  )
}

function Fingerprint({ r }: { r: Report }) {
  const rank = r.rank!
  const v = verdict(r)
  const same = (name: string) => normalize(name) === normalize(r.model.id)
  const family = rank.candidates.find((c) => same(c.name))?.family
  const calibrated = rank.candidates.every((c) => c.probability != null)
  const best = rank.candidates[0]?.score || 1
  const answered = r.tasks.find((t) => t.model)?.model
  const routes = r.tasks.filter((t) => t.status === 'done').map((t) => t.route)
  const tone = v.kind === 'drop' ? 'drop' : ['match', 'quick'].includes(rank.status) ? 'ok' : ''
  const basis = [
    [
      '有效样本',
      rank.used +
        ' / 3 份' +
        (rank.status === 'quick' ? '，第一份已经对得上，没有再测' : rank.used < 3 ? '，不够下结论' : ''),
    ],
    [
      '库内概率',
      rank.probability == null
        ? '未校准，三份样本齐了才有'
        : `首位 ${rank.top}，${percent(rank.probability)}，${rank.probability >= 0.8 ? '超过' : '没到'} 80% 的判定线`,
    ],
    ['网关返回', answered || '没有提供模型名'],
    [
      '实际账号',
      routes.length && routes.every((x) => x === 'confirmed') ? '与指定账号一致' : '网关没有回显账号，未确认',
    ],
    ['参考库', r.bank?.slice(0, 10) || '未知'],
  ]
  return (
    <section>
      <h3>像哪个模型</h3>
      {rank.candidates.length ? (
        <div className="cands">
          {rank.candidates.map((c, i) => (
            <div key={c.name}>
              <span className={i ? '' : 'strong'}>
                {c.name}
                <small>{same(c.name) ? '声明的模型' : family && c.family === family ? '同系列' : ''}</small>
              </span>
              <Bar
                value={calibrated ? c.probability! : c.score / best}
                tone={i ? 'plain' : tone || 'plain'}
              />
              <small>{calibrated ? percent(c.probability!) : c.score.toFixed(2)}</small>
            </div>
          ))}
        </div>
      ) : (
        <p className="dim">回答不像模型产生的数字，没有排名。</p>
      )}
      <details>
        <summary>为什么这样判</summary>
        <dl>
          {basis.map(([k, x]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{x}</dd>
            </div>
          ))}
        </dl>
      </details>
      <p className="note">
        {calibrated
          ? '百分比只在参考库的模型之间比较。单次偏离不能证明模型被替换，隔几小时再测更可靠。'
          : '数字是排名分，还没有校准，只供参考。'}
      </p>
    </section>
  )
}

function Quiz({ r, peers }: { r: Report; peers: Report[] }) {
  const task = r.tasks.find((t) => t.kind === 'ability')!
  const grades = task.grades!
  const miss = grades.findIndex((g) => !g.pass)
  const [at, setAt] = useState(Math.max(0, miss))
  const q = task.questions![at]
  const g = grades[at]
  const steps = q.steps ?? []
  const same = peers.flatMap((p) => {
    const t = p.tasks.find((x) => x.kind === 'ability')
    return t?.prompt === task.prompt && t.grades ? [t.grades[at].pass] : []
  })
  const right = same.filter(Boolean).length
  const big = (value: string) => (value === '' ? '空字符串' : value)
  return (
    <section>
      <h3>
        智商题，{grades.length} 道答对 {grades.filter((x) => x.pass).length} 道
      </h3>
      <div className="quiz">
        {grades.map((x, i) => (
          <button key={x.name} aria-pressed={i === at} onClick={() => setAt(i)}>
            {x.name}
            <b className={x.pass ? 'ok' : 'drop'}>{x.pass ? '答对' : '答错'}</b>
          </button>
        ))}
      </div>
      <div className="answer">
        <div>
          <p className="ask">{q.ask ?? q.prompt}</p>
          {q.code && <pre>{q.code}</pre>}
          {q.items && (
            <div className="items">
              {q.items.map((n, i) => (
                <span key={i} className={n % 2 ? '' : 'on'}>
                  {n}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="compare">
          <div>
            <small>正确答案</small>
            <strong>{big(g.expected)}</strong>
          </div>
          <div>
            <small>模型的回答</small>
            <strong className={g.pass ? 'ok' : 'drop'}>{big(g.actual)}</strong>
          </div>
        </div>
        {steps.length > 0 && (
          <div>
            <small>解题步骤</small>
            <ol>
              {steps.map((s, i) => (
                <li key={i}>
                  <span>{s.text}</span>
                  <b>{s.calc ? s.calc + ' = ' + s.value : s.value}</b>
                  {!g.pass && i < steps.length - 1 && s.value === g.actual && <em>答案停在这一步</em>}
                </li>
              ))}
            </ol>
          </div>
        )}
        {same.length > 0 && (
          <p>
            同一道题，其他 {same.length} 个账号
            {right === same.length ? '都答对了' : right ? `里有 ${right} 个答对` : '也都答错了'}。
          </p>
        )}
      </div>
    </section>
  )
}

function line(t: Task) {
  const time = `首段 ${seconds(t.firstText)}，共 ${seconds(t.elapsed)}`
  const route =
    t.route === 'confirmed' ? '，路由与指定账号一致' : t.route === 'mismatch' ? '，应答的不是这个账号' : ''
  return t.error || time + route + (t.tokens != null ? `，${t.tokens} tokens` : '')
}
async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    // Clipboard permission is not granted inside every plugin frame.
    const area = document.createElement('textarea')
    area.value = text
    document.body.append(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    if (!ok) throw Error('没有剪贴板权限')
  }
}
function Records({ r }: { r: Report }) {
  const [said, say] = useState('')
  const v = verdict(r)
  const run = async (text: string) => {
    try {
      await copy(text)
      say('已复制')
    } catch {
      say('复制失败，请手动选择文字')
    }
  }
  // Exported text never carries the account label.
  const summary = () =>
    [
      `降了么：${v.label}${v.why ? '，' + v.why : ''}`,
      `模型：${r.model.id}（${r.effort || '默认推理'}）`,
      `时间：${new Date(r.started).toLocaleString('zh-CN')}`,
      explain(r),
      ...r.tasks.map((t, i) => `${part(r, i)}：${line(t)}`),
    ].join('\n')
  return (
    <details className="records">
      <summary>请求记录</summary>
      <div className="list">
        {r.tasks.map((t, i) => (
          <div key={i}>
            <span>{part(r, i)}</span>
            <span className="dim">{line(t)}</span>
            {t.text && <code>{t.text}</code>}
          </div>
        ))}
      </div>
      <div className="flex">
        <button onClick={() => run(summary())}>复制摘要</button>
        <button onClick={() => run(JSON.stringify(r, null, 2))}>复制完整记录</button>
        <span className="dim" role="status">
          {said}
        </span>
      </div>
    </details>
  )
}

export function Detail({
  name,
  model,
  models,
  runs,
  active,
  peers,
  lock,
  usable,
  bank,
  onModel,
  onAgain,
  onRetry,
  onClose,
}: {
  name: string
  model: string
  models: string[]
  runs: Report[]
  active?: Report
  peers: Report[]
  lock: boolean
  usable: boolean
  bank: string
  onModel: (id: string) => void
  onAgain: () => void
  onRetry: (id: string) => void
  onClose: () => void
}) {
  const [picked, setPicked] = useState('')
  const live = going(active) ? active : undefined
  const latest = runs.at(-1)?.id
  useEffect(() => setPicked(''), [latest, model])
  const found = runs.findIndex((r) => r.id === picked)
  const at = found < 0 ? runs.length - 1 : found
  const r = live ?? runs[at]
  const v = r && verdict(r)
  const lost = r && !live ? failed(r).length : 0
  const patch = lost > 0 && lost < r.tasks.length && (!r.bank || r.bank === bank)
  return (
    <article className="detail" aria-label="检测报告">
      <header>
        <div>
          <b className="name">{name}</b>
          <div className="sub">
            {usable && (
              <ModelMenu
                models={models}
                value={model}
                other="只改这个账号"
                name={'这个账号的检测模型 ' + short(model)}
                disabled={lock}
                onPick={onModel}
              />
            )}
            {r && (
              <span>
                {[r.effort || '默认推理', !live && when(r.started), r.auto && '自动检测']
                  .filter(Boolean)
                  .join('，')}
              </span>
            )}
          </div>
        </div>
        <button className="plain close" aria-label="关闭报告" onClick={onClose}>
          <X size={17} aria-hidden />
        </button>
      </header>
      {live ? (
        <>
          <h2>{live.attempts ? '检测中' : '排队中'}</h2>
          <div className="parts">
            {live.tasks.map((t, i) => (
              <div key={i}>
                <span>{part(live, i)}</span>
                <Bar value={fraction(t)} bad={t.status === 'error'} />
                <small>
                  {t.status === 'error'
                    ? '没有完成'
                    : t.kind === 'ability'
                      ? { queued: '等待', running: '答题中', done: '已答完', cancelled: '已停止' }[t.status]
                      : Math.min(t.count, t.expected) + ' / ' + t.expected}
                </small>
              </div>
            ))}
          </div>
        </>
      ) : !r || !v ? (
        <>
          <h2>{usable ? '还没测' : '未启用'}</h2>
          <p>
            {usable ? '测一次之后，结论和历次变化会显示在这里。' : '在 Magpie 里启用这个账号后就可以检测。'}
          </p>
          {usable && (
            <button disabled={lock} onClick={onAgain}>
              检测这个账号
            </button>
          )}
        </>
      ) : (
        <>
          <div className="verdict">
            <div>
              <h2 className={v.kind}>{v.label}</h2>
              <p>{explain(r)}</p>
            </div>
            {usable && (
              <button disabled={lock} onClick={() => (patch ? onRetry(r.id) : onAgain())}>
                {patch ? (lost === 1 ? '只补这一份' : `只补这 ${lost} 份`) : '再测一次'}
              </button>
            )}
          </div>
          <Chart runs={runs} at={at} onPick={(i) => setPicked(runs[i].id)} />
          {r.rank && <Fingerprint r={r} />}
          {ability(r) && <Quiz key={r.id + r.attempts} r={r} peers={peers} />}
          <Records key={r.id} r={r} />
        </>
      )}
    </article>
  )
}
