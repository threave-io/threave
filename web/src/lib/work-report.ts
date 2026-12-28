import type { AgentEvent, Session } from './api'
import { isRecord, isTransientEvent } from './events'

const stages = ['Deployed', 'Needs QA', 'In review', 'Blocked', 'Failed', 'Unknown'] as const
export type ReportStage = typeof stages[number]
export type ReportRow = {
  stage: ReportStage
  evidence: string
  advice: 'Archive' | 'Hold'
  label: string
}

export const reportInstructions = [
  'Return one Markdown table with columns Session | Status | Evidence | Advice.',
  'Use the exact session ID in the first column. Use one row per selected session.',
  'Allowed status values are ' + stages.join(', ') + '. Give the source or state that evidence is missing.',
  'Use Archive or Hold for advice. Do not archive or make changes.',
].join(' ')

function cells(line: string) {
  const row = line.trim()
  return row.startsWith('|') && row.endsWith('|') ? row.slice(1,-1).split('|').map(cell=>cell.trim()) : []
}

// Parse only the explicit report convention. The parent can make claims,
// never authorize actions. Missing, ambiguous or foreign IDs get no claim.
function parseReport(text: string, ids: Set<string>) {
  const lines = text.split(/\r?\n/)
  const rows = new Map<string, ReportRow>()
  const seen = new Set<string>()
  let fence = ''
  let found = false
  for (let i=0; i<lines.length; i++) {
    const line = lines[i]
    if (fence) {
      const closing = line.trim()
      if (closing.startsWith(fence) && [...closing].every(char=>char===fence[0])) fence = ''
      continue
    }
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (opening) { fence = opening[1]; continue }
    if (!/^ {0,3}\|/.test(line)) continue
    const header = cells(line).join('|').toLowerCase()
    if (header !== 'session|status|evidence|advice' && header !== 'ticket|status|evidence|advice') continue
    if (found) return new Map<string, ReportRow>()
    found = true
    const rule = cells(lines[i+1] ?? '')
    if (rule.length !== 4 || !rule.every(cell=>/^:?-{3,}:?$/.test(cell))) return rows
    i++
    while (i+1<lines.length && /^ {0,3}\|/.test(lines[i+1])) {
      const fields = cells(lines[++i])
      if (fields.length !== 4) return new Map<string, ReportRow>()
      const [target, status, evidence, advice] = fields
      const link = /^\[([^\]]+)\]\(\/sessions\/([\w-]+)\)(?:\s+.*)?$/.exec(target)
      const id = link?.[2] ?? target
      if (!ids.has(id)) continue
      if (seen.has(id)) { rows.delete(id); continue }
      seen.add(id)
      const stage = stages.find(value=>value===status)
      if (!stage || !evidence || (advice!=='Archive' && advice!=='Hold')) continue
      rows.set(id,{ stage, evidence, advice, label:link?.[1] ?? id })
    }
  }
  return found ? rows : null
}

export function latestWorkReport(parentID: string, sessions: readonly Session[], events: readonly AgentEvent[]) {
  const ids = new Set(sessions.filter(s=>s.parent_session_id===parentID).map(s=>s.id))
  const messages = events.filter(e=>e.session_id===parentID && e.type==='agent.message.completed'
    && e.status==='completed' && !isTransientEvent(e)).sort((a,b)=>b.seq-a.seq)
  for (const event of messages) {
    if (!isRecord(event.payload) || typeof event.payload.text !== 'string') continue
    const rows = parseReport(event.payload.text, ids)
    if (rows) return { event, rows }
  }
  return null
}
