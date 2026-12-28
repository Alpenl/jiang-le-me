import type { Question } from './schema'

// Use identical instances across the accounts in one comparison. Never execute model output.
export function questions(rand = Math.random): Question[] {
  const roll = (n: number) => Math.floor(rand() * n)
  const colors = 3 + roll(5),
    need = 3 + roll(5)
  const seed = 10 + roll(50),
    n = 5 + roll(4),
    k = 2 + roll(6),
    mod = 41 + roll(57)
  let x = seed
  for (let i = 0; i < n; i++) x = (x * k + i) % mod
  const a = 37 + roll(41),
    b = 12 + roll(14),
    c = 3 + roll(6)
  const list = Array.from({ length: 9 }, () => 10 + roll(80))
  const q = (name: string, key: string, prompt: string, answer: unknown) => ({
    name,
    key,
    prompt,
    answer: String(answer),
  })
  return [
    q(
      '逻辑推理',
      'logic',
      `袋中有${colors}种颜色的球，每种均有100个。闭眼不放回取球，至少取几个才能保证有${need}个同色球？`,
      colors * (need - 1) + 1,
    ),
    q(
      '代码推演',
      'code',
      `以下 JavaScript 执行完的 x 是多少？let x=${seed}; for(let i=0;i<${n};i++) x=(x*${k}+i)%${mod};`,
      x,
    ),
    q(
      '多步计算',
      'math',
      `有${a}箱货物，每箱${b}件，先取走${c}箱再散取${c + 3}件，剩下多少件？`,
      (a - c) * b - c - 3,
    ),
    q(
      '约束遵循',
      'filter',
      `从 [${list.join(', ')}] 中选出所有偶数，保留重复，按降序用英文逗号连接，不加空格。没有则返回空字符串。`,
      list
        .filter((v) => v % 2 === 0)
        .sort((x, y) => y - x)
        .join(','),
    ),
  ]
}
export function questionPrompt(q: Question[]) {
  return (
    '逐题求解，只输出一个合法 JSON 对象，不要解释或 Markdown。键为英文题号，值为数字或字符串。\n' +
    q.map((t) => t.key + ' ' + t.prompt).join('\n')
  )
}
export function grade(q: Question[], text: string) {
  let result
  try {
    result = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''))
  } catch {
    throw Error('答案不是有效 JSON，可单独重试')
  }
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw Error('答案缺少 JSON 对象')
  return q.map((t) => {
    const value = result[t.key]
    const actual = typeof value === 'string' || typeof value === 'number' ? String(value) : '未作答'
    return { name: t.name, expected: t.answer, actual: actual.slice(0, 120), pass: actual === t.answer }
  })
}
