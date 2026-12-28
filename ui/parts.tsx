import React, { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { ability, verdict, type Mode, type Report, type Task } from '../src/schema'

export const modes: { id: Mode; name: string; info: string }[] = [
  { id: 'both', name: '综合检测', info: '三份指纹加四道智商题，结论最可靠' },
  { id: 'lite', name: '省额度', info: '先测一份指纹和智商题，对不上再补到三份' },
  { id: 'fingerprint', name: '只比指纹', info: '看回答习惯像不像声明的模型' },
  { id: 'ability', name: '只做智商题', info: '不需要参考库，只看答得对不对' },
]
export const span = ([low, high]: [number, number], n = 1) =>
  low === high ? String(low * n) : low * n + ' 至 ' + high * n
export const short = (model: string) => model.slice(model.indexOf('/') + 1)
export const seconds = (n?: number) => (n == null ? '—' : (n / 1000).toFixed(1) + ' 秒')
export function when(n: number) {
  const d = new Date(n)
  const time = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  const day = (offset: number) => {
    const x = new Date()
    x.setDate(x.getDate() + offset)
    return x.toDateString() === d.toDateString()
  }
  return (
    (day(0) ? '今天' : day(-1) ? '昨天' : day(1) ? '明天' : `${d.getMonth() + 1}/${d.getDate()}`) + ' ' + time
  )
}
export const going = (r?: Report) => !!r && !r.ended
export const part = (r: Report, i: number) => (r.tasks[i].kind === 'ability' ? '智商题' : '指纹 ' + (i + 1))
export const fraction = (t: Task) =>
  t.status === 'queued'
    ? 0
    : t.status !== 'running' || t.kind === 'ability'
      ? t.status === 'running'
        ? 0.5
        : 1
      : Math.min(1, t.count / t.expected)

const counts = ['零', '一', '两', '三', '四']
/** One plain sentence for the report heading. */
export function explain(r: Report) {
  const v = verdict(r)
  const name = short(r.model.id)
  const grades = ability(r)
  const right = grades?.filter((g) => g.pass).length ?? 0
  const quiz = grades ? (right === grades.length ? '四道智商题全对' : `智商题答对 ${right} 道`) : ''
  if (v.kind === 'drop') return `声明的是 ${name}，回答习惯却更像 ${r.rank!.top}。` + (quiz && quiz + '。')
  if (v.kind === 'ok') {
    if (!r.rank) return quiz + '。这次没有比对指纹，不能说明模型有没有被换。'
    if (r.rank.status === 'quick') return `一份指纹就指向 ${name}，${quiz}，没有再补测。`
    return `指纹与 ${name} 一致` + (quiz ? `，${quiz}。` : '。')
  }
  if (v.kind === 'unsure') {
    if (r.rank?.known === false) return `参考库里没有 ${name}，指纹比不出结论。` + (quiz && quiz + '。')
    if (!r.rank || ['match', 'quick'].includes(r.rank.status))
      return (r.rank ? `指纹与 ${name} 一致，但` : '') + `${quiz}。再测一次会更清楚。`
    if (!r.rank.top)
      return '这几份数字不像模型写的，没法比对。' + (quiz && quiz + '。') + '再测一次会更清楚。'
    return `最像 ${r.rank.top}，但把握不到 80%。` + (quiz && quiz + '。') + '隔一会儿再测更可靠。'
  }
  const lost = r.tasks.flatMap((t, i) => (t.error ? [{ t, i }] : []))
  if (!lost.length) return v.why + '。'
  const ok = r.tasks.length - lost.length
  const first = `${part(r, lost[0].i)}：${lost[0].t.error}`
  return (
    (lost.length === 1 ? first : `${counts[lost.length] ?? lost.length}次请求没有完成。${first}`) +
    (ok ? `。其余 ${ok} 次请求正常，补上就能出结论。` : '。')
  )
}

export function Bars({ r }: { r: Report }) {
  return (
    <span className="bars">
      {r.tasks.map((t, i) => (
        <Bar key={i} value={fraction(t)} bad={t.status === 'error'} />
      ))}
    </span>
  )
}
export function Bar({ value, tone = '', bad }: { value: number; tone?: string; bad?: boolean }) {
  return (
    <span className="bar">
      <i className={bad ? 'fail' : tone} style={{ width: Math.max(0, Math.min(1, value)) * 100 + '%' }} />
    </span>
  )
}

const HEIGHT = { ok: 12, fail: 12, unsure: 18, drop: 25 }
export function Trend({ runs }: { runs: Report[] }) {
  const points = runs.map((r, i) => {
    const v = verdict(r)
    return { kind: v.kind, label: v.label, x: 115 - (runs.length - 1 - i) * 15.5, y: HEIGHT[v.kind] }
  })
  const label = runs.length
    ? `最近 ${runs.length} 次：` + points.map((p) => p.label).join('、')
    : '没有历史记录'
  return (
    <svg className="trend" role="img" aria-label={label} width="118" height="30" viewBox="0 0 118 30">
      {points.length > 0 && <path className="base" d="M3 12H115" />}
      <polyline points={points.map((p) => p.x + ',' + p.y).join(' ')} />
      {points.map((p) => (
        <circle key={p.x} className={p.kind} cx={p.x} cy={p.y} r="3" />
      ))}
    </svg>
  )
}

/** A button with a panel below it. Closes on Escape or a click elsewhere. */
export function Menu({
  label,
  name,
  className = '',
  disabled,
  children,
}: {
  label: React.ReactNode
  name: string
  className?: string
  disabled?: boolean
  children: (close: () => void) => React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', key, true)
    }
  }, [open])
  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])
  return (
    <div className={'menu ' + className} ref={root}>
      <button
        ref={button}
        disabled={disabled}
        aria-expanded={open}
        aria-label={name}
        onClick={() => setOpen(!open)}
      >
        {label}
        <ChevronDown size={13} aria-hidden />
      </button>
      {open && (
        <section className="pop" aria-label={name}>
          {children(() => {
            setOpen(false)
            button.current?.focus()
          })}
        </section>
      )}
    </div>
  )
}
export function Segments<T extends string | number>({
  value,
  options,
  onPick,
  disabled,
  name,
}: {
  value: T
  options: { id: T; name: string; disabled?: boolean }[]
  onPick: (id: T) => void
  disabled?: boolean
  name: string
}) {
  return (
    <div className="seg" role="group" aria-label={name}>
      {options.map((o) => (
        <button
          key={o.id}
          aria-pressed={o.id === value}
          disabled={disabled || o.disabled}
          onClick={() => onPick(o.id)}
        >
          {o.name}
        </button>
      ))}
    </div>
  )
}
export function ModelMenu({
  models,
  value,
  other,
  name,
  onPick,
  disabled,
}: {
  models: string[]
  value: string
  other: string
  name: string
  onPick: (id: string) => void
  disabled?: boolean
}) {
  return (
    <Menu label={short(value)} name={name} className="models" disabled={disabled}>
      {(close) =>
        models.map((id) => (
          <button
            key={id}
            aria-pressed={id === value}
            onClick={() => {
              onPick(id)
              close()
            }}
          >
            {short(id)}
            <small>{id === value ? '当前' : other}</small>
          </button>
        ))
      }
    </Menu>
  )
}
