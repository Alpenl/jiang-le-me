import React, { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { ability, verdict, type Mode, type Report, type Task } from '../src/schema'

export const modes: { id: Mode; name: string; info: string }[] = [
  { id: 'both', name: '综合检测', info: '三份指纹加所选智商题，结论最可靠' },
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
  const quiz = grades ? (right === grades.length ? `${grades.length} 道智商题全对` : `智商题答对 ${right} / ${grades.length} 道`) : ''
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

export function Bar({ value, tone = '' }: { value: number; tone?: string }) {
  return (
    <span className="bar">
      <i className={tone} style={{ width: Math.max(0, Math.min(1, value)) * 100 + '%' }} />
    </span>
  )
}
/** The last eight results as small bars. A shorter bar looks more like a downgrade. */
export function Trend({ runs }: { runs: Report[] }) {
  const all = runs.map(verdict)
  const label = all.length
    ? `最近 ${all.length} 次：` + all.map((v) => v.label).join('、')
    : '没有历史记录'
  return (
    <span className="trend" role="img" aria-label={label}>
      {Array.from({ length: 8 - all.length }, (_, i) => (
        <i key={'none' + i} />
      ))}
      {all.map((v, i) => (
        <i key={i} className={v.kind} />
      ))}
    </span>
  )
}

const GLYPHS = {
  ok: 'M7 12.6l3.4 3.4L17 9',
  drop: 'M12 6.5v10.5M7.5 12.8L12 17.3l4.5-4.5',
  unsure: 'M9 9.3a3 3 0 1 1 4.4 2.7c-1 .5-1.4 1.1-1.4 2M12 17.4v.01',
  fail: 'M12 6.8v6.2M12 17v.01',
  none: 'M8 12h8',
}
export function Glyph({ kind }: { kind: keyof typeof GLYPHS }) {
  return (
    <span className={'glyph ' + kind} aria-hidden>
      <svg viewBox="0 0 24 24">
        <path d={GLYPHS[kind]} />
      </svg>
    </span>
  )
}

const OPENAI =
  'M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365 2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z'
/** The maker's mark for a model or provider name, else its first letter. */
export function Mark({ name }: { name: string }) {
  if (/claude|anthropic/i.test(name))
    return (
      <svg className="mark claude" viewBox="0 0 24 24" aria-hidden>
        <path d="M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9" />
      </svg>
    )
  if (/gpt|codex|openai/i.test(name))
    return (
      <svg className="mark" viewBox="0 0 24 24" aria-hidden>
        <path d={OPENAI} />
      </svg>
    )
  return (
    <span className="mark letter" aria-hidden>
      {name.slice(0, 1).toUpperCase()}
    </span>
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
        <ChevronDown size={12} aria-hidden />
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
    <Menu label={<span>{short(value)}</span>} name={name} className="models" disabled={disabled}>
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
            <Mark name={id} />
            <span>{short(id)}</span>
            <small>{id === value ? '当前' : other}</small>
          </button>
        ))
      }
    </Menu>
  )
}
/** Chooses every model a provider's accounts are tested on. At least one stays on. */
export function ModelPicks({
  models,
  picks,
  name,
  disabled,
  lock,
  onPick,
}: {
  models: string[]
  picks: string[]
  name: string
  disabled?: boolean
  lock?: boolean
  onPick: (ids: string[]) => void
}) {
  const label = picks.length === 1 ? short(picks[0]) : picks.length + ' 个模型'
  return (
    <Menu label={<span>{label}</span>} name={name + ' ' + label} className="models" disabled={disabled}>
      {() => (
        <>
          <p className="note">可以勾选多个，每个模型单独出结果</p>
          {models.map((id) => {
            const on = picks.includes(id)
            return (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={lock || (on && picks.length === 1)}
                  onChange={() => onPick(models.filter((m) => (m === id ? !on : picks.includes(m))))}
                />
                <Mark name={id} />
                <span>{short(id)}</span>
              </label>
            )
          })}
        </>
      )}
    </Menu>
  )
}
