import { useCallback, useEffect, useRef, useState } from 'react'
import { listSessionInstructions, updateSessionInstruction, type SessionInstruction } from '@/lib/api'

type InstructionsSnapshot = {
  sessionID: string
  instructions: SessionInstruction[]
}

type InstructionsError = {
  sessionID: string
  message: string
}

const emptyInstructions: SessionInstruction[] = []

export function useSessionInstructions(sessionID: string | undefined, revision: number, offline: boolean) {
  const [snapshot, setSnapshot] = useState<InstructionsSnapshot | null>(null)
  const [loadError, setLoadError] = useState<InstructionsError | null>(null)
  const [changeError, setChangeError] = useState<InstructionsError | null>(null)
  const [changingSessionID, setChangingSessionID] = useState<string | null>(null)
  const [retryCount, setRetryCount] = useState(0)
  const refreshRequest = useRef<AbortController | null>(null)
  const changeRequest = useRef<AbortController | null>(null)
  const changing = changingSessionID === sessionID

  useEffect(() => {
    setChangingSessionID(null)
    return () => {
      changeRequest.current?.abort()
      changeRequest.current = null
    }
  }, [sessionID])

  useEffect(() => {
    if (!sessionID || offline || changing) return
    const controller = new AbortController()
    refreshRequest.current = controller
    void listSessionInstructions(sessionID, controller.signal).then((instructions) => {
      if (controller.signal.aborted) return
      setSnapshot({ sessionID, instructions })
      setLoadError(null)
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return
      setLoadError({ sessionID, message: error instanceof Error ? error.message : 'Request failed.' })
    })
    return () => controller.abort()
  }, [changing, offline, revision, retryCount, sessionID])

  const changeInstruction = useCallback(async (messageSeq: number, pinned: boolean) => {
    if (!sessionID || offline || changeRequest.current) return
    // Reconcile after the write settles so an older GET cannot overwrite it.
    refreshRequest.current?.abort()
    const controller = new AbortController()
    changeRequest.current = controller
    setChangingSessionID(sessionID)
    setChangeError(null)
    try {
      const instructions = await updateSessionInstruction(sessionID, messageSeq, pinned, controller.signal)
      if (controller.signal.aborted) return
      setSnapshot({ sessionID, instructions })
      setLoadError(null)
    } catch (error) {
      if (controller.signal.aborted) return
      setChangeError({ sessionID, message: error instanceof Error ? error.message : 'Request failed.' })
    } finally {
      if (changeRequest.current === controller) {
        changeRequest.current = null
        setChangingSessionID(null)
      }
    }
  }, [offline, sessionID])

  return {
    instructions: snapshot?.sessionID === sessionID ? snapshot?.instructions ?? emptyInstructions : emptyInstructions,
    disabled: offline || changing || snapshot?.sessionID !== sessionID,
    loadError: loadError?.sessionID === sessionID ? loadError?.message : undefined,
    changeError: changeError?.sessionID === sessionID ? changeError?.message : undefined,
    changeInstruction,
    retry: () => setRetryCount((current) => current + 1),
  }
}
