import { getMessageSubmissionStatus, submitMessage } from './api'
import { readPendingSubmissions, removePendingSubmission, savePendingSubmission } from './pending-submissions'

// The session has already been created. Never consult current selection or
// create another session while recovering an uncertain first message.
export async function submitFirstPrompt(sessionID: string, content: string, id: string) {
  const pending = await readPendingSubmissions(sessionID)
  if (pending.length) {
    if (pending.length !== 1 || pending[0].id !== id || pending[0].content !== content) {
      throw new Error('Check the pending message in the created session before sending another task.')
    }
    const receipt = await getMessageSubmissionStatus(sessionID, id)
    if (receipt.state === 'accepted') {
      await removePendingSubmission(id)
      return
    }
    if (receipt.state !== 'not_received') {
      throw new Error(receipt.state === 'rejected'
        ? 'The first message was rejected. Close this dialog and edit the saved draft in the session.'
        : 'Delivery is uncertain. Check the existing session before retrying.')
    }
  } else {
    await savePendingSubmission({ id, sessionID, content, attachments: [], skills: [], queue: false,
      createdAt: new Date().toISOString() })
  }
  await submitMessage(sessionID, content, undefined, [], false, [], id)
  await removePendingSubmission(id)
}
