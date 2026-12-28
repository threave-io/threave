import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { agentLabels, type AgentAvailability } from '@/lib/api'
import './first-use.css'

type FirstUseProps = {
  agents: AgentAvailability[] | null | undefined
  hasHistory: boolean
  onStart: (prompt: string) => void
  onOpenSkills: () => void
  onDismiss: () => void
}

const starters = [
  {
    label: 'Review a diff',
    prompt: 'Review the diff I provide, or inspect the current workspace diff if you have access. Flag bugs and missing tests, cite affected files and lines when known, and suggest what to verify. Ask for the diff if you need it. Leave files unchanged.',
  },
  {
    label: 'Audit a layout',
    prompt: 'Audit the layout from screenshots or a description I provide, or inspect the relevant workspace files if you have access. Check hierarchy, narrow-screen behavior, and keyboard access. Cite what you inspected, flag what you could not verify, and suggest fixes. Ask which screen to audit if unclear. Leave files unchanged.',
  },
]

export function FirstUse({ agents, hasHistory, onStart, onOpenSkills, onDismiss }: FirstUseProps) {
  const headingID = useId()
  const prerequisitesID = useId()
  // The fake adapter is for test and demo data and cannot inspect a real project.
  const providers = agents?.filter(({ type }) => type !== 'fake')
  const available = providers?.filter((agent) => agent.available) ?? []
  const unavailable = providers?.filter((agent) => !agent.available) ?? []
  const checking = agents === undefined
  const noneAvailable = providers !== undefined && available.length === 0
  const availability = checking ? 'Checking agent availability…'
    : agents === null ? 'Couldn’t check agent availability. The server will check your selection when you create a session.'
      : noneAvailable ? 'No coding agent or Direct model endpoint is available.'
        : `Detected on the server: ${available.map(({ type }) => agentLabels[type]).join(', ')}.`

  const starterOptions = (
    <div className="first-use-starters">
      <p role="status" className="first-use-status">{availability}</p>
      {noneAvailable || agents === null || unavailable.length > 0 ? (
        <details className="first-use-details" open={noneAvailable || undefined}>
          <summary>Agent setup</summary>
          {unavailable.length > 0 ? (
            <ul className="first-use-setup-list">
              {unavailable.map(({ type, error }) => (
                <li key={type}><strong>{agentLabels[type]}</strong> · {error || 'Unavailable on the Threave host.'}</li>
              ))}
            </ul>
          ) : null}
          <p>On the Threave host, install a supported coding CLI, make it available on PATH, and sign in or configure its model if required. For a local model server, configure Direct with its OpenAI-compatible endpoint.</p>
        </details>
      ) : null}
      {noneAvailable ? null : (
        <>
          <p id={prerequisitesID}>Choose a starter to prefill a draft. In New session, choose your workspace and agent, review the permission policy when offered, then select Create and start. Ask lets supported agents request approval for actions that require it. With Direct, paste the relevant diff or layout details into the draft.</p>
          <div className="first-use-actions">
            {starters.map(({ label, prompt }) => (
              <Button key={label} type="button" variant="outline" disabled={checking}
                aria-describedby={prerequisitesID} onClick={() => onStart(prompt)}>
                {label}
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  )

  return (
    <section className="first-use" aria-labelledby={headingID}>
      <div className="first-use-header">
        <h2 id={headingID}>{hasHistory ? 'Pick up where you left off' : 'Start your first task'}</h2>
        <Button type="button" variant="ghost" onClick={onDismiss}>Hide guide</Button>
      </div>
      {hasHistory ? (
        <>
          <p>Reopen a session from the list to read its saved result and send a follow-up. Runs can continue after you close the browser while the Threave server stays online.</p>
          <details className="first-use-details">
            <summary>Try a starter task</summary>
            {starterOptions}
          </details>
        </>
      ) : starterOptions}
      <details className="first-use-details">
        <summary>Where work runs</summary>
        <p>Threave runs coding CLIs and their tools on the machine hosting the server. The agent’s model configuration determines where inference runs. Hosted models receive the context the agent sends to the provider. Direct sends prompts and conversation context to its configured endpoint, which can run on your machine or remotely. Direct provides text responses and has no file, shell, or delegation tools.</p>
      </details>
      <details className="first-use-details">
        <summary>Delegate, resume, and reuse work</summary>
        <ul className="first-use-workflow">
          <li>In a coding session with delegation enabled, ask the lead to delegate one focused check and summarize the result. Open the child from the session tree or the parent’s Work tab to inspect its output, then select the parent in the tree to return.</li>
          {!hasHistory && <li>After closing the browser, reopen the same Threave server and select the session to read its saved result or send a follow-up. Runs can continue while the server stays online.</li>}
          <li>Save a repeatable procedure in Skills. To use an existing skill, choose it from Skills in the composer and review the draft before sending.</li>
          <li>For recurring prompts, use Scheduled tasks in the settings of an unarchived session on a server that supports schedules. Enabled tasks run in that session while the server is online.</li>
        </ul>
        <Button type="button" variant="outline" onClick={onOpenSkills}>Open Skills</Button>
      </details>
    </section>
  )
}
