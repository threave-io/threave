import type { SidebarStatus } from '@/lib/sidebar-status'

const labels = {
  'pending-permission': 'Session pending approval',
  'pending-input': 'Session pending user input',
  'unseen-idle': 'Session has unseen results',
  error: 'Session has an error',
  failed: 'Session status: failed',
  running: 'Session status: running',
  idle: 'Session status: idle',
}

// A stable callback ref starts only on entry to the waiting state. Every
// layer uses the document epoch, including rows revealed mid-cycle.
function breathe(circle: SVGCircleElement | null) {
  if (!circle?.animate) return
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const dot = !circle.classList.contains('session-child-status')
  const low = { opacity: 'var(--breath-min, 0.55)', ...(dot && { transform: 'scale(0.9)' }), easing: 'ease-in-out' }
  const high = { opacity: 1, ...(dot && { transform: 'scale(1)' }), easing: 'ease-in-out' }
  let animation: Animation | undefined
  const update = () => {
    animation?.cancel()
    if (reduced.matches) return
    animation = circle.animate([low, high, low], { duration: 2200, iterations: Infinity })
    animation.startTime = 0
  }
  update()
  reduced.addEventListener('change', update)
  return () => {
    reduced.removeEventListener('change', update)
    animation?.cancel()
  }
}

export function StatusBadge({ status }: { status: SidebarStatus }) {
  const { state, outer, badge } = status
  const hollow = state === 'idle' || state === 'running'
  // Rotate both active arcs together so a later start cannot change their phase.
  return (
    <svg className="session-status" viewBox="0 0 18 18" width="18" height="18"
      role="img" aria-label={labels[badge]} data-state={badge} fill="none" strokeLinecap="round">
      {hollow ? (
        state === 'idle' && <circle cx="9" cy="9" r="4.375" strokeWidth="1.25" stroke="currentColor" data-tone={state} />
      ) : <circle ref={state === 'waiting' ? breathe : undefined} cx="9" cy="9" r="5" fill="currentColor" data-tone={state} />}
      {outer !== 'idle' && outer !== 'running' && (
        <circle ref={outer === 'waiting' ? breathe : undefined} className="session-child-status" data-state={outer} data-tone={outer}
          cx="9" cy="9" r="7" stroke="currentColor" strokeWidth="2" />
      )}
      {(state === 'running' || outer === 'running') && (
        <g className="session-spinner" data-tone="running" stroke="currentColor" strokeWidth="2" strokeDasharray="75 25">
          {state === 'running' && <circle cx="9" cy="9" r="4" pathLength="100" />}
          {outer === 'running' && <circle className="session-child-status" data-state={outer}
            cx="9" cy="9" r="7" pathLength="100" transform="rotate(180 9 9)" />}
        </g>
      )}
    </svg>
  )
}
