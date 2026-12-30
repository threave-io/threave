import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { UserInputAnswers, UserInputQuestion } from '@/lib/api'
import type { PendingUserInputRequest } from '@/lib/events'

type Answer = { choices: string[]; text: string }
type Draft = { page: number; answers: Map<string, Answer>; sending: boolean; error: string }

// Kept in memory across session switches. Never write answers to prompt storage.
function createDraft() {
  let value: Draft = { page: 0, answers: new Map(), sending: false, error: '' }
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    update(patch: Partial<Draft>) {
      value = { ...value, ...patch }
      listeners.forEach(listener => listener())
    },
  }
}

export type InputDrafts = Map<string, ReturnType<typeof createDraft>>
export type InputRequest = {
  requests: PendingUserInputRequest[]
  disabled: boolean
  drafts?: InputDrafts
  onAnswer: (id: string, answers: UserInputAnswers) => Promise<void>
}

function values(question: UserInputQuestion, answer?: Answer) {
  if (!answer) return []
  const custom = question.is_other && answer.text.trim()
  if (!custom || (!question.multi_select && answer.choices.length)) return answer.choices
  return [...new Set([...answer.choices, custom])]
}

export function useInputResponse(sessionID: string | undefined, input?: InputRequest) {
  const [local] = useState<InputDrafts>(() => new Map())
  const drafts = input?.drafts ?? local
  const [selected, setSelected] = useState<number>()
  const requests = input?.requests
  const request = requests?.find(item => item.seq === selected) ?? requests?.[0]
  const key = sessionID + '/' + request?.seq + '/' + request?.requestID
  const store = useMemo(() => drafts.get(key) ?? createDraft(), [drafts, key])
  const draft = useSyncExternalStore(store.subscribe, store.get)
  useLayoutEffect(() => {
    if (!input || input.disabled) return
    const live = new Set(input.requests.map(item => sessionID + '/' + item.seq + '/' + item.requestID))
    for (const id of drafts.keys()) {
      if (id.startsWith(sessionID + '/') && !live.has(id)) drafts.delete(id)
    }
    if (request) drafts.set(key, store)
  }, [drafts, key, store, sessionID, input, request])

  if (!request || !input) return null
  const page = Math.min(draft.page, request.questions.length - 1)
  const question = request.questions[page]
  const answer = draft.answers.get(question.id) ?? { choices: [], text: '' }
  const sending = draft.sending || request.submitting
  const disabled = Boolean(input.disabled || sending || request.deliveryError)
  const last = page === request.questions.length - 1
  function edit(next: Answer) {
    if (disabled || store.get().sending) return
    store.update({ answers: new Map(draft.answers).set(question.id, next), error: '' })
  }
  function choose(label: string) {
    const choices = answer.choices.includes(label) ? answer.choices.filter(item => item !== label)
      : question.multi_select ? [...answer.choices, label] : [label]
    edit({ ...answer, choices })
  }

  return {
    key, request, page, question, answer, last, disabled, sending, choose,
    error: request.deliveryError || draft.error,
    valid: values(question, answer).length > 0,
    selectRequest: setSelected,
    previous: () => store.update({ page: page - 1, error: '' }),
    type: (text: string) => edit({ text, choices: question.multi_select ? answer.choices : [] }),
    async advance() {
      if (disabled || store.get() !== draft || !values(question, answer).length) return
      if (!last) {
        store.update({ page: page + 1, error: '' })
        return
      }
      const entries = request.questions.map(item => [item.id, { answers: values(item, draft.answers.get(item.id)) }] as const)
      const missing = entries.findIndex(([, value]) => !value.answers.length)
      if (missing >= 0) {
        store.update({ page: missing, error: 'Answer this question before submitting.' })
        return
      }
      store.update({ sending: true, error: '' })
      try {
        // Keep locked until the server acknowledges or withdraws the request.
        await input.onAnswer(request.requestID, Object.fromEntries(entries))
      } catch (error) {
        store.update({ sending: false, error: error instanceof Error ? error.message : 'Failed to submit answer' })
      }
    },
  }
}

export type InputResponse = NonNullable<ReturnType<typeof useInputResponse>>
