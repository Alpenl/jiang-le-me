import React, { useEffect, useRef, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import type { QuizSet } from '../src/schema'
import { candy, limits, parseCustom, parseQuiz, presets } from '../src/quiz'

type Custom = QuizSet['custom'][number]
const columns = { manual: '手动', scheduled: '自动' } as const
type Column = keyof typeof columns
const sides: Column[] = ['manual', 'scheduled']

export function QuestionPicker({
  value,
  source,
  close,
  save,
  saving,
  error,
}: {
  value: QuizSet
  source: Column
  close: () => void
  save: (next: QuizSet) => Promise<boolean>
  saving: boolean
  error: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, set] = useState(value)
  const [editor, edit] = useState<Custom>()
  const [problem, warn] = useState('')
  const [remove, confirm] = useState('')
  const [show, reveal] = useState(false)
  const keys = [...presets, ...draft.custom].map((q) => q.key)
  const editing = draft.custom.some((q) => q.key === editor?.key)
  const leave = () => {
    warn('')
    confirm('')
    edit(undefined)
  }
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  function select(side: Column, ids: string[]) {
    warn('')
    set({ ...draft, [side]: keys.filter((id) => ids.includes(id)) })
  }
  function toggle(side: Column, key: string) {
    const ids = draft[side]
    select(side, ids.includes(key) ? ids.filter((id) => id !== key) : [...ids, key])
  }
  function drop(key: string) {
    set({
      custom: draft.custom.filter((q) => q.key !== key),
      manual: draft.manual.filter((id) => id !== key),
      scheduled: draft.scheduled.filter((id) => id !== key),
    })
    leave()
  }
  function applyQuestion(q: Custom) {
    const next = editing
      ? { ...draft, custom: draft.custom.map((item) => (item.key === q.key ? q : item)) }
      : { ...draft, custom: [...draft.custom, q], [source]: [...draft[source], q.key] }
    try {
      const custom = parseCustom(next.custom)
      set({ ...next, custom })
      leave()
    } catch (e) {
      warn((e as Error).message)
    }
  }
  async function commit() {
    try {
      warn('')
      if (await save(parseQuiz(draft))) close()
    } catch (e) {
      warn((e as Error).message)
    }
  }
  function checks(q: { key: string; name: string }) {
    return sides.map((side) => (
      <input
        type="checkbox"
        key={side}
        checked={draft[side].includes(q.key)}
        aria-label={columns[side] + '检测 · ' + q.name}
        onChange={() => toggle(side, q.key)}
      />
    ))
  }
  return (
    <dialog
      className="questions"
      ref={dialog}
      aria-labelledby="question-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!saving) editor ? leave() : close()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.stopPropagation()
      }}
    >
      <header>
        <h2 id="question-title">{editor ? (editing ? '编辑题目' : '添加题目') : '选择智商题'}</h2>
        {!editor && (
          <button
            disabled={draft.custom.length >= limits.count}
            onClick={() => {
              leave()
              edit({
                key:
                  'q_' +
                  Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join(''),
                name: '',
                prompt: '',
                answer: '',
              })
            }}
          >
            <Plus size={14} /> 添加题目
          </button>
        )}
      </header>
      {editor ? (
        <form
          id="edit-question"
          key={editor.key}
          onSubmit={(e) => {
            e.preventDefault()
            applyQuestion(editor)
          }}
        >
          <label>
            题名
            <input
              autoFocus
              required
              maxLength={limits.name}
              placeholder="例如，星期推算"
              value={editor.name}
              onChange={(e) => edit({ ...editor, name: e.target.value })}
            />
          </label>
          <label>
            题目
            <textarea
              required
              rows={5}
              maxLength={limits.prompt}
              placeholder="写明问题和答案格式，例如只答一个整数。"
              value={editor.prompt}
              onChange={(e) => edit({ ...editor, prompt: e.target.value })}
            />
          </label>
          <label>
            标准答案
            <input
              required
              maxLength={limits.answer}
              value={editor.answer}
              placeholder="数字或简短文字，按原文精确匹配"
              onChange={(e) => edit({ ...editor, answer: e.target.value })}
            />
          </label>
          <p className="note">检测时只发送题目，标准答案留在本机判分。请勿填写敏感信息。</p>
          {editing && draft.scheduled.includes(editor.key) && (
            <p className="unsure">这道题也用于自动检测，修改后会一起生效。</p>
          )}
        </form>
      ) : (
        <section className="q-list">
          <p className="note">手动和自动分别勾选。选中的题合并为一次请求，「只比指纹」会跳过答题。</p>
          <div className="q-row q-heading">
            <b>内置题目</b>
            {sides.map((side) => (
              <label key={side} title={'全选或清空' + columns[side] + '题目'}>
                {columns[side]}
                <input
                  type="checkbox"
                  aria-label={'全选' + columns[side] + '题目'}
                  checked={draft[side].length === keys.length}
                  ref={(el) => {
                    if (el) el.indeterminate = !!draft[side].length && draft[side].length < keys.length
                  }}
                  onChange={(e) => select(side, e.target.checked ? keys : [])}
                />
              </label>
            ))}
          </div>
          {presets.map((q) => (
            <div className="q-row" key={q.key}>
              <div>
                <b>{q.name}</b>
                {q.key === 'candy' && (
                  <button className="plain q-link" aria-expanded={show} onClick={() => reveal(!show)}>
                    {show ? '收起' : '查看题目'}
                  </button>
                )}
                <small>{q.hint}</small>
                {q.key === 'candy' && show && <p className="q-preview">{candy.prompt}</p>}
              </div>
              {checks(q)}
            </div>
          ))}
          <h3>自定义题目 · {draft.custom.length}</h3>
          {!draft.custom.length && <p className="note">点击「添加题目」，可用自己的题目和标准答案检测。</p>}
          {draft.custom.map((q) => (
            <div className="q-row" key={q.key}>
              <div>
                <b>{q.name}</b>
                <button
                  className="plain"
                  aria-label={'编辑' + q.name}
                  onClick={() => {
                    leave()
                    edit(q)
                  }}
                >
                  <Pencil size={13} />
                </button>
                <button className="plain" aria-label={'删除' + q.name} onClick={() => confirm(q.key)}>
                  <Trash2 size={13} />
                </button>
                {remove === q.key ? (
                  <div className="q-confirm">
                    从题库和选题中删除？
                    <button className="plain drop" onClick={() => drop(q.key)}>
                      确认删除
                    </button>
                    <button className="plain" onClick={() => confirm('')}>
                      取消
                    </button>
                  </div>
                ) : (
                  <small title={q.prompt}>{q.prompt}</small>
                )}
              </div>
              {checks(q)}
            </div>
          ))}
        </section>
      )}
      {(problem || error) && (
        <p className="drop q-error" role="alert">
          {problem || error}
        </p>
      )}
      <footer>
        <small>
          {editor
            ? '返回列表后点击保存生效'
            : `手动 ${draft.manual.length} 题 · 自动 ${draft.scheduled.length} 题`}
        </small>
        <button disabled={saving} onClick={editor ? leave : close}>
          取消
        </button>
        {editor ? (
          <button className="primary" form="edit-question" type="submit">
            完成
          </button>
        ) : (
          <button className="primary" disabled={saving} onClick={commit}>
            保存
          </button>
        )}
      </footer>
    </dialog>
  )
}
