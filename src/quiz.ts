import type { Question, Step } from './schema'

const step = (text: string, calc: string, value: string | number): Step => ({
  text,
  calc,
  value: String(value),
})

// Use identical instances across the accounts in one comparison. Never execute model output.
export function questions(rand = Math.random): Question[] {
  const roll = (n: number) => Math.floor(rand() * n)
  const colors = 3 + roll(5),
    need = 3 + roll(5)
  const seed = 10 + roll(50),
    n = 5 + roll(4),
    k = 2 + roll(6),
    mod = 41 + roll(57)
  const loop: Step[] = []
  let x = seed
  for (let i = 0; i < n; i++) {
    const next = (x * k + i) % mod
    loop.push(step('i = ' + i, `(${x} × ${k} + ${i}) % ${mod}`, next))
    x = next
  }
  const a = 37 + roll(41),
    b = 12 + roll(14),
    c = 3 + roll(6)
  const list = Array.from({ length: 9 }, () => 10 + roll(80))
  const evens = list.filter((v) => v % 2 === 0)
  const sorted = [...evens].sort((x, y) => y - x)
  const worst = colors * (need - 1)
  return [
    {
      name: '逻辑推理',
      key: 'logic',
      prompt: `袋中有${colors}种颜色的球，每种均有100个。闭眼不放回取球，至少取几个才能保证有${need}个同色球？`,
      answer: String(worst + 1),
      steps: [
        step(`最坏时每种颜色先取到 ${need - 1} 个`, `${colors} × ${need - 1}`, worst),
        step(`再取 1 个，必有一种满 ${need} 个`, `${worst} + 1`, worst + 1),
      ],
    },
    {
      name: '代码推演',
      key: 'code',
      prompt: `以下 JavaScript 执行完的 x 是多少？let x=${seed}; for(let i=0;i<${n};i++) x=(x*${k}+i)%${mod};`,
      answer: String(x),
      ask: '这段 JavaScript 执行完，x 是多少？',
      code: `let x = ${seed};\nfor (let i = 0; i < ${n}; i++)\n  x = (x * ${k} + i) % ${mod};`,
      steps: loop,
    },
    {
      name: '多步计算',
      key: 'math',
      prompt: `有${a}箱货物，每箱${b}件，先取走${c}箱再散取${c + 3}件，剩下多少件？`,
      answer: String((a - c) * b - c - 3),
      steps: [
        step(`取走 ${c} 箱后剩下的箱数`, `${a} − ${c}`, a - c),
        step('换算成件数', `${a - c} × ${b}`, (a - c) * b),
        step(`再减去散取的 ${c + 3} 件`, `${(a - c) * b} − ${c + 3}`, (a - c) * b - c - 3),
      ],
    },
    {
      name: '约束遵循',
      key: 'filter',
      prompt: `从 [${list.join(', ')}] 中选出所有偶数，保留重复，按降序用英文逗号连接，不加空格。没有则返回空字符串。`,
      answer: sorted.join(','),
      ask: '从下面的数里选出所有偶数，保留重复，从大到小排列，用英文逗号连接，不加空格。',
      items: list,
      steps: [
        step('选出偶数', '', evens.join(',') || '一个也没有'),
        step('从大到小排列', '', sorted.join(',') || '空字符串'),
      ],
    },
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
