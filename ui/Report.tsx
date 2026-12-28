import React from 'react'
import { RotateCcw } from 'lucide-react'
import { ability, status, complete, type Report, type Task } from '../src/schema'
export const modes = { both: '综合检测', fingerprint: '模型指纹', ability: '能力测验' }
export const modeInfo = [
  { id: 'both', info: '3 份指纹 + 4 道能力题' },
  { id: 'fingerprint', info: '比对模型行为与参考库' },
  { id: 'ability', info: '逻辑、代码、计算与约束' },
] as const
export const pct = (n?: number | null) => (n == null ? '未校准' : (n * 100).toFixed(1) + '%')
export const seconds = (n?: number) => (n == null ? '—' : n < 1000 ? n + ' ms' : (n / 1000).toFixed(1) + ' s')
export const short = (model: string) => model.slice(model.indexOf('/') + 1)
export const stamp = (n: number) =>
  new Date(n).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
const tone = (s: string) =>
  s === '通过'
    ? 'good'
    : ['请求失败', '路由异常', '评分异常'].includes(s)
      ? 'bad'
      : ['未检测', '已取消', '未启用', '等待中'].includes(s)
        ? 'neutral'
        : 'warn'
export const avg = (r: Report) => {
  const a = r.tasks.flatMap((t) => (t.firstText != null ? [t.firstText] : []))
  return a.length ? Math.round(a.reduce((x, y) => x + y) / a.length) : undefined
}
export function Badge({ r }: { r?: Report }) {
  const label = status(r)
  return (
    <span className={'badge ' + tone(label)}>
      <i />
      {label}
    </span>
  )
}
export function Result({ r }: { r: Report }) {
  const a = ability(r)
  return (
    <div className="result">
      <Badge r={r} />
      <small>
        {r.rank?.top || ''}
        {a ? '  ' + a.filter((x) => x.pass).length + '/4 题' : ''}
        {!r.ended ? '  ' + complete(r) + '/' + r.tasks.length : ''}
      </small>
    </div>
  )
}
export function Sample({
  t,
  i,
  retry,
  compact = false,
}: {
  compact?: boolean
  t: Task
  i: number
  retry?: () => void
}) {
  const s = { queued: '待检测', running: '生成中', done: '已完成', error: '未完成', cancelled: '已取消' }[
    t.status
  ]
  return (
    <article className="sample">
      <div className="flex">
        <b>{t.kind === 'ability' ? '动态能力测验' : '指纹样本 ' + (i + 1)}</b>
        <span className={'tag ' + t.status}>{s}</span>
        <span className="push">
          {t.kind === 'fingerprint'
            ? Math.min(t.expected, t.count) + ' / ' + t.expected
            : t.grades
              ? '答对 ' + t.grades.filter((g) => g.pass).length + ' / 4 题'
              : '共 4 题'}
        </span>
        {retry && (
          <button className="small" onClick={retry}>
            <RotateCcw />
            补测 1 次
          </button>
        )}
      </div>
      {t.kind === 'fingerprint' && (
        <progress className={t.status} value={Math.min(t.expected, t.count)} max={t.expected} />
      )}
      {compact && t.kind === 'ability' && (
        <progress
          className={t.status}
          aria-label="答对题数"
          value={t.grades?.filter((g) => g.pass).length || 0}
          max={4}
        />
      )}
      {compact ? (
        <div className="meta timing">
          <span>首段文本 {seconds(t.firstText)}</span>
          <span>耗时 {seconds(t.elapsed ?? (t.started ? Date.now() - t.started : undefined))}</span>
        </div>
      ) : (
        <div className="meta">
          首字节 {seconds(t.firstByte)}　首段文本 {seconds(t.firstText)}　耗时{' '}
          {seconds(t.elapsed ?? (t.started ? Date.now() - t.started : undefined))}
          {t.tokens != null ? '　' + t.tokens + ' tokens' : ''}
        </div>
      )}
      {t.error && <p className="red">{t.error}</p>}
      {!compact && (
        <>
          {t.grades?.map((g, n) => (
            <details key={g.name}>
              <summary className={g.pass ? 'positive' : 'red'}>
                {g.name} · {g.pass ? '通过' : '未通过'}
              </summary>
              <p>{t.questions?.[n].prompt}</p>
              <p>
                正确答案 {g.expected || '空字符串'}　模型回答 {g.actual || '空字符串'}
              </p>
            </details>
          ))}
          <details>
            <summary>请求与响应</summary>
            <p>
              网关返回模型　{t.model || '未提供'}
              <br />
              实际路由　
              {t.route === 'confirmed'
                ? '与指定账号一致'
                : t.route === 'mismatch'
                  ? '与指定账号不符'
                  : '未确认'}
            </p>
            <pre>{t.prompt}</pre>
            <pre>{t.text || '暂无输出'}</pre>
          </details>
        </>
      )}
    </article>
  )
}
