export type Mode = 'both' | 'fingerprint' | 'ability'
export type Model = {
  id: string
  title?: string
  api: 'responses' | 'chat_completions' | 'messages'
  efforts: string[]
}
export type Account = { id: string; name: string; provider: string; enabled: boolean; models: Model[] }
export type Target = { account: string; model: string }
export type Question = { name: string; key: string; prompt: string; answer: string }
export type Task = {
  kind: 'fingerprint' | 'ability'
  prompt: string
  expected: number
  questions?: Question[]
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled'
  count: number
  text: string
  error?: string
  started?: number
  elapsed?: number
  firstByte?: number
  firstText?: number
  model?: string
  route?: 'confirmed' | 'mismatch' | 'unknown'
  tokens?: number
  grades?: { name: string; expected: string; actual: string; pass: boolean }[]
}
export type Ranking = {
  used: number
  decision: string
  top: string
  probability: number | null
  candidates: { name: string; score: number }[]
  status: 'match' | 'different' | 'partial' | 'unknown'
}
export type Report = {
  id: string
  account: string
  name: string
  provider: string
  model: Model
  mode: Mode
  effort: string
  timeout: number
  started: number
  ended?: number
  bank?: string
  tasks: Task[]
  rank?: Ranking
  scoreError?: string
  attempts: number
}
export type Snapshot = { busy: boolean; active: Report[]; history: Report[]; bank: string; issue?: string }
export const complete = (r: Report) => r.tasks.filter((t) => t.status === 'done').length
export const ability = (r: Report) => r.tasks.find((t) => t.kind === 'ability')?.grades
export const countCalls = (m: Mode) => (m === 'both' ? 4 : m === 'ability' ? 1 : 3)
export function status(r?: Report) {
  if (!r) return '未检测'
  if (!r.ended) return r.tasks.some((t) => t.status === 'running') ? '检测中' : '等待中'
  if (r.tasks.some((t) => t.route === 'mismatch')) return '路由异常'
  if (r.tasks.some((t) => t.status === 'cancelled')) return '已取消'
  if (!complete(r)) return '请求失败'
  if (complete(r) < r.tasks.length) return '部分完成'
  if (r.scoreError) return '评分异常'
  if (r.rank?.status === 'different') return '指纹偏离'
  if (ability(r)?.some((g) => !g.pass)) return '有错题'
  if (r.rank && r.rank.status !== 'match') return '待复核'
  return '通过'
}
