import React, { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { ability, failed, sameModel, verdict, type Report, type Task } from '../src/schema'
import { Bar, explain, fraction, Glyph, going, Mark, ModelMenu, part, seconds, short, when } from './parts'

const percent = (n: number) => (n < 0.01 ? '<1%' : n > 0.99 ? '>99%' : Math.round(n * 100) + '%')
const matched = (r: Report) => !!r.rank && ['match', 'quick'].includes(r.rank.status)

/** Declared model against the measured one, with the quiz score beside them. */
function Compare({ r, children }: { r: Report; children: React.ReactNode }) {
  const v = verdict(r)
  const rank = r.rank
  const grades = ability(r)
  const tone = v.kind === 'drop' ? 'drop' : matched(r) ? 'ok' : ''
  const sure = !rank?.top
    ? ''
    : rank.probability != null
      ? percent(rank.probability)
      : rank.status === 'quick'
        ? '只测一份'
        : '未定'
  return (
    <div className={'versus' + (grades ? ' scored' : '')}>
      <div className="tile">
        <small>声明的模型</small>
        {children}
      </div>
      <span className={'sign ' + tone} aria-hidden>
        {tone === 'ok' ? '=' : tone === 'drop' ? '≠' : '?'}
      </span>
      <div className={'tile ' + tone}>
        <small>
          回答更像<b className={tone}>{sure}</b>
        </small>
        <strong>
          {rank?.top ? (
            <>
              <Mark name={rank.top} />
              <span>{rank.top}</span>
            </>
          ) : (
            <span className="dim">{r.mode === 'ability' ? '没有比对指纹' : '没有结果'}</span>
          )}
        </strong>
      </div>
      {grades && (
        <div className="tile score">
          <small>智商题</small>
          <strong>
            {grades.filter((g) => g.pass).length} / {grades.length}
            <span className="pips" aria-hidden>
              {grades.map((g) => (
                <i key={g.name} className={g.pass ? 'ok' : 'drop'} />
              ))}
            </span>
          </strong>
        </div>
      )}
    </div>
  )
}

function History({ runs, at, onPick }: { runs: Report[]; at: number; onPick: (i: number) => void }) {
  return (
    <section className="history">
      <h3>
        最近 {runs.length} 次<small>越矮越像降了</small>
      </h3>
      <div className="columns">
        {runs.map((r, i) => {
          const v = verdict(r)
          const [day, time] = when(r.started).split(' ')
          const again = i > 0 && when(runs[i - 1].started).split(' ')[0] === day
          const label = `${day} ${time}，${v.label}`
          return (
            <button key={r.id} title={label} aria-label={label} aria-pressed={i === at} onClick={() => onPick(i)}>
              <i className={v.kind} />
              <span>{again ? time : day}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

function Candidates({ r }: { r: Report }) {
  const rank = r.rank!
  const same = (name: string) => sameModel(name, r.model.id)
  const family = rank.candidates.find((c) => same(c.name))?.family
  const calibrated = rank.candidates.every((c) => c.probability != null)
  const best = rank.candidates[0]?.score || 1
  const tone = verdict(r).kind === 'drop' ? 'drop' : matched(r) ? 'ok' : 'plain'
  return (
    <section>
      <h3>
        像哪个模型{!calibrated && rank.candidates.length > 0 && <small>排名分，未校准</small>}
      </h3>
      {rank.candidates.length ? (
        <div className="cands">
          {rank.candidates.map((c, i) => (
            <div key={c.name}>
              <span>
                <span className={i ? '' : 'strong'}>{c.name}</span>
                <small>{same(c.name) ? (c.name === short(r.model.id) ? '声明的' : '同一模型') : family && c.family === family ? '同系列' : ''}</small>
                <small>{calibrated ? percent(c.probability!) : c.score.toFixed(2)}</small>
              </span>
              <Bar value={calibrated ? c.probability! : c.score / best} tone={i ? 'plain' : tone} />
            </div>
          ))}
        </div>
      ) : (
        <p className="dim">回答不像模型产生的数字，没有排名。</p>
      )}
    </section>
  )
}

function basisOf(r: Report) {
  const rank = r.rank
  if (!rank) return []
  const answered = r.tasks.find((t) => t.model)?.model
  const routes = r.tasks.filter((t) => t.status === 'done').map((t) => t.route)
  return [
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
      routes.length && routes.every((x) => x === 'confirmed') ? '与指定账号一致' : '部分请求无法唯一匹配，账号未确认',
    ],
    ['参考库', r.bank?.slice(0, 10) || '未知'],
  ]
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
    if (p.id === r.id) return []
    const t = p.tasks.find((x) => x.kind === 'ability')
    return p.batch === r.batch && t?.prompt === task.prompt && t.grades?.[at] ? [t.grades[at].pass] : []
  })
  const right = same.filter(Boolean).length
  const big = (value: string) => (value === '' ? '空字符串' : value)
  return (
    <section className="quiz">
      <div className="picker">
        <h3>智商题</h3>
        {grades.map((x, i) => (
          <button key={x.name} title={x.name} aria-pressed={i === at} onClick={() => setAt(i)}>
            <span>{x.name}</span>
            <b className={x.pass ? 'ok' : 'drop'}>{x.pass ? '答对' : '答错'}</b>
          </button>
        ))}
      </div>
      <div className="answer">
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
        <div className="pair">
          <div className="tile">
            <small>正确答案</small>
            <strong>{big(g.expected)}</strong>
          </div>
          <div className={'tile ' + (g.pass ? 'ok' : 'drop')}>
            <small>模型的回答</small>
            <strong className={g.pass ? 'ok' : 'drop'}>{big(g.actual)}</strong>
          </div>
        </div>
        {steps.length > 0 && (
          <ol aria-label="解题步骤">
            {steps.map((s, i) => {
              const stop = !g.pass && i < steps.length - 1 && s.value === g.actual
              return (
                <li key={i} className={stop ? 'stop' : ''}>
                  <i aria-hidden>{i + 1}</i>
                  <span>{s.text}</span>
                  <b>{s.calc ? s.calc + ' = ' + s.value : s.value}</b>
                  {stop && <em>答案停在这一步</em>}
                </li>
              )
            })}
          </ol>
        )}
        {same.length > 0 && (
          <p className="note">
            同一道题，同批其他 {same.length} 项检测
            {right === same.length ? '都答对了' : right ? `里有 ${right} 项答对` : '都答错了'}。
          </p>
        )}
      </div>
    </section>
  )
}

function line(t: Task) {
  const time = `首段 ${seconds(t.firstText)}，共 ${seconds(t.elapsed)}`
  const route =
    t.route === 'confirmed'
      ? t.routeSource === 'usage' ? '，用量记录已确认账号' : '，网关已确认账号'
      : t.route === 'mismatch' ? '，应答的不是这个账号' : '，账号未确认'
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
function CopyButton({ label, text }: { label: string; text: () => string }) {
  const [said, say] = useState('')
  useEffect(() => {
    if (!said) return
    const t = setTimeout(() => say(''), 2500)
    return () => clearTimeout(t)
  }, [said])
  return (
    <button
      onClick={() =>
        copy(text()).then(
          () => say('已复制'),
          () => say('复制失败'),
        )
      }
    >
      <span role="status">{said || label}</span>
    </button>
  )
}
/** Exported text never carries the account label. */
function summary(r: Report) {
  const v = verdict(r)
  return [
    `降了么：${v.label}${v.why ? '，' + v.why : ''}`,
    `模型：${r.model.id}（${r.effort || '默认推理'}）`,
    `时间：${new Date(r.started).toLocaleString('zh-CN')}`,
    explain(r),
    ...r.tasks.map((t, i) => `${part(r, i)}：${line(t)}`),
  ].join('\n')
}
function Records({ r }: { r: Report }) {
  const lost = failed(r).length
  const basis = basisOf(r)
  return (
    <details className="records">
      <summary>
        <ChevronRight size={14} aria-hidden />
        {basis.length ? '判定依据和请求记录' : '请求记录'}
        <small>
          {r.tasks.length} 次请求，{lost ? lost + ' 次没有完成' : '全部成功'}
        </small>
      </summary>
      <div>
        <dl>
          {basis.map(([k, x]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{x}</dd>
            </div>
          ))}
          {r.tasks.map((t, i) => (
            <div key={i}>
              <dt>{part(r, i)}</dt>
              <dd>
                {line(t)}
                {t.text && <code>{t.text}</code>}
              </dd>
            </div>
          ))}
        </dl>
        {r.rank && (
          <p className="note">
            {r.rank.probability != null
              ? '百分比只在参考库的模型之间比较。单次偏离不能证明模型被替换，隔几小时再测更可靠。'
              : '数字是排名分，还没有校准，只供参考。'}
          </p>
        )}
        <CopyButton label="复制完整记录" text={() => JSON.stringify(r, null, 2)} />
      </div>
    </details>
  )
}

function Progress({ r, last }: { r: Report; last?: Report }) {
  const state = (t: Task) =>
    t.status === 'running'
      ? t.kind === 'ability'
        ? '答题中'
        : '接收中'
      : { queued: '等待', done: '完成', error: '没有完成', cancelled: '已停止' }[t.status]
  const text = (t: Task) => {
    if (t.error) return t.error
    if (t.status === 'queued') return t.kind === 'ability' ? t.expected + ' 道题一次发出' : '还没开始'
    const first = t.firstText != null ? `首段 ${seconds(t.firstText)}` : t.count ? '' : '等待首个答案'
    if (t.kind === 'ability') return t.status === 'done' ? t.expected + ' 道题已答完，' + first : first || '正在接收答案'
    return `${Math.min(t.count, t.expected)} / ${t.expected} 个数字` + (first && '，' + first)
  }
  return (
    <section className="progress">
      <div className="parts">
        {r.tasks.map((t, i) => (
          <div key={i} className={t.status}>
            <h3>
              {part(r, i)}
              <small>{state(t)}</small>
            </h3>
            <Bar value={fraction(t)} tone={{ done: 'ok', error: 'plain', cancelled: 'plain' }[t.status as string]} />
            <small>{text(t)}</small>
          </div>
        ))}
      </div>
      <p className="note">
        {last
          ? `上次结果是${verdict(last).label}，${when(last.started)}。测完会自动换成新报告。`
          : '测完会在这里显示报告。'}
      </p>
    </section>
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
  enabled,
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
  enabled: boolean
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
  const v = r && !live ? verdict(r) : undefined
  const lost = v ? failed(r).length : 0
  const patch = lost > 0 && lost < r.tasks.length && (!r.bank || r.bank === bank)
  const chooser = usable && (
    <div className="chosen">
      <Mark name={model} />
      <ModelMenu
        models={models}
        value={model}
        other="只改这个账号"
        name={'这个账号的检测模型 ' + short(model)}
        disabled={lock}
        onPick={onModel}
      />
    </div>
  )
  return (
    <article className="detail" aria-label="检测报告">
      <header>
        <button className="plain back" aria-label="返回账号列表" onClick={onClose}>
          <ChevronLeft size={18} aria-hidden />
        </button>
        <div className="who">
          <h2>{name}</h2>
          <small>
            {!enabled && '未启用 · '}
            {r
              ? [live ? short(r.model.id) : when(r.started), r.effort ? '推理 ' + r.effort : '默认推理', r.auto && '自动检测']
                  .filter(Boolean)
                  .join('，')
              : usable
                ? '还没测'
                : '没有可测的模型'}
          </small>
        </div>
        {v && <CopyButton key={r.id} label="复制摘要" text={() => summary(r)} />}
        {v && usable && (
          <button disabled={lock} onClick={() => (patch ? onRetry(r.id) : onAgain())}>
            {patch ? (lost === 1 ? '只补这一份' : `只补这 ${lost} 份`) : '再测一次'}
          </button>
        )}
      </header>
      {!enabled && usable && (
        <p className="note">这次检测会使用该账号的额度，不会启用账号或改变日常路由。</p>
      )}
      {live ? (
        <Progress r={live} last={runs.at(-1)} />
      ) : !v ? (
        <section className="blank">
          <h3>{usable ? '这个账号还没测过' : '没有可测的模型'}</h3>
          <p>{usable ? '测一次之后，结论和历次变化会显示在这里。' : '请在 Magpie 中检查这个账号的模型列表。'}</p>
          {chooser}
          {usable && (
            <button disabled={lock} onClick={onAgain}>
              检测这个账号
            </button>
          )}
        </section>
      ) : (
        <>
          <section className="verdict">
            <div>
              <Glyph kind={v.kind} />
              <div>
                <h3 className={v.kind}>{v.label}</h3>
                <p>{explain(r)}</p>
              </div>
            </div>
            <Compare r={r}>{chooser}</Compare>
          </section>
          <div className="evidence">
            {r.rank && <Candidates r={r} />}
            <History runs={runs} at={at} onPick={(i) => setPicked(runs[i].id)} />
          </div>
          {ability(r) && <Quiz key={r.id + r.attempts} r={r} peers={peers} />}
          <Records key={r.id} r={r} />
        </>
      )}
    </article>
  )
}
