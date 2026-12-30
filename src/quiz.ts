import type { Question, QuizSet, Step } from './schema'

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
export const presets = [
  { key: 'logic', name: '逻辑推理', hint: '不放回取球，求同色球的保底数量' },
  { key: 'code', name: '代码推演', hint: '推算 JavaScript 循环的最终结果' },
  { key: 'math', name: '多步计算', hint: '先整箱再散取，计算剩余件数' },
  { key: 'filter', name: '约束遵循', hint: '筛选偶数，按要求排序和输出' },
  { key: 'candy', name: '摸糖问题', hint: '按形状取糖，保证凑出指定的两种搭配之一' },
]
export const initialQuiz: QuizSet = {
  manual: presets.map((p) => p.key),
  // Existing automatic checks keep their four questions until explicitly edited.
  scheduled: presets.slice(0, 4).map((p) => p.key),
  custom: [],
}

export const limits = { name: 24, prompt: 2000, answer: 120, count: 30, bytes: 48000 }
export function parseCustom(items: QuizSet['custom']) {
  if (!Array.isArray(items) || items.length > limits.count) throw Error('题库格式无效或题目过多')
  const keys = new Set(presets.map((q) => q.key))
  const names = new Set(presets.map((q) => q.name))
  const custom = items.map((q) => {
    if (!q || typeof q.key !== 'string' || !/^q_[a-z0-9]{1,40}$/.test(q.key) || keys.has(q.key))
      throw Error('自定义题号无效或重复')
    for (const field of ['name', 'prompt', 'answer'] as const) {
      if (typeof q[field] !== 'string' || !q[field].trim() || q[field].length > limits[field])
        throw Error('请填写完整的题名、题目和标准答案，并检查长度')
    }
    const name = q.name.trim()
    if (names.has(name)) throw Error('题名重复，请换一个名字')
    keys.add(q.key)
    names.add(name)
    return { key: q.key, name, prompt: q.prompt.trim(), answer: q.answer.trim() }
  })
  if (new TextEncoder().encode(JSON.stringify(custom)).length > limits.bytes)
    throw Error('自定义题库过大，请缩短题目或删除部分题目')
  return custom
}

export function parseQuiz(value: QuizSet): QuizSet {
  const custom = parseCustom(value?.custom)
  const keys = new Set([...presets, ...custom].map((q) => q.key))
  function pick(ids: string[], label: string) {
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.some((id) => !keys.has(id)) ||
      new Set(ids).size !== ids.length
    )
      throw Error(label + '请至少选择一道有效题目，不能重复')
    return [...ids]
  }
  return { custom, manual: pick(value.manual, '手动检测'), scheduled: pick(value.scheduled, '自动检测') }
}

export const candy: Question = {
  key: 'candy',
  name: '摸糖问题',
  prompt: [
    '袋子里有三种口味的糖：苹果、桃子、西瓜。每种口味都有圆形和五角星两种形状。',
    '每次取一颗，不放回。可以凭手感选择形状，但不能凭手感分辨口味。',
    '圆形：苹果 7 颗、桃子 9 颗、西瓜 8 颗。',
    '五角星：苹果 7 颗、桃子 6 颗、西瓜 4 颗。',
    '最少取多少颗，才能保证手里的糖中可以选出下列任意一组搭配？',
    '① 圆形苹果 + 五角星桃子；② 五角星苹果 + 圆形桃子。只答最少颗数。',
  ].join('\n'),
  answer: '21',
  steps: [
    step('先取圆形，超过 8 颗西瓜，必有苹果或桃子', '8 + 1', 9),
    step('五角星中最多 11 颗非桃子、10 颗非苹果，取 12 颗必有这两种口味', '7 + 4 + 1', 12),
    step(
      '两种形状都按西瓜、苹果、桃子的顺序出。若只取 20 颗，取到圆形桃子时最多 4 颗星形，取到星形桃子时最多 8 颗圆形，另一形状只能是西瓜',
      '',
      '20 颗不够',
    ),
    step('圆形中的苹果或桃子都能配上另一口味的五角星', '9 + 12', 21),
  ],
}

export function selectedQuiz(set: QuizSet, auto: boolean): Question[] {
  const pool = [...questions(), candy, ...set.custom]
  const keys = auto ? set.scheduled : set.manual
  let customNumber = 0
  return keys.map((key) => {
    const q = pool.find((p) => p.key === key)
    if (!q) throw Error('题目已变化，请重新选题')
    // Keep custom storage IDs out of prompts. Each run retains its own answer key.
    return key.startsWith('q_') ? { ...q, key: 'custom' + ++customNumber } : q
  })
}

export function questionPrompt(q: Question[]) {
  return (
    '逐题求解，只输出一个合法 JSON 对象，不要解释或 Markdown。键为题目前的英文题号（含可能的数字后缀），值为数字或字符串。\n' +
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
    const answered = typeof value === 'string' || typeof value === 'number'
    return {
      name: t.name,
      expected: t.answer,
      actual: actual.slice(0, 120),
      pass: answered && actual === t.answer,
    }
  })
}
