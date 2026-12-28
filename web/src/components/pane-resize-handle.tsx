import { useRef } from 'react'

type Props = {
  side: 'left' | 'right'
  value: number
  min: number
  max: number
  onResize: (width?: number) => void
}

export function PaneResizeHandle({ side, value, min, max, onResize }: Props) {
  const drag = useRef<{ id: number, x: number, value: number } | null>(null)
  const sign = side === 'left' ? 1 : -1
  return (
    <button
      type="button"
      role="separator"
      aria-label={side === 'left' ? 'Resize sessions pane' : 'Resize inspector'}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={value + ' pixels'}
      title="Drag or use arrow keys to resize. Double-click to reset."
      className="pane-resize-handle shrink-0"
      onDoubleClick={() => onResize()}
      onPointerDown={event => {
        if (event.button !== 0 || drag.current) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { id: event.pointerId, x: event.clientX, value }
      }}
      onPointerMove={event => {
        const start = drag.current
        if (start && event.pointerId === start.id) onResize(start.value + sign * (event.clientX - start.x))
      }}
      onLostPointerCapture={() => { drag.current = null }}
      onKeyDown={event => {
        const step = (event.shiftKey ? 48 : 16) * sign
        const next: Record<string, number> = {
          ArrowLeft: value - step, ArrowRight: value + step, Home: min, End: max,
        }
        if (!Object.hasOwn(next, event.key)) return
        event.preventDefault()
        onResize(next[event.key])
      }}
    />
  )
}
