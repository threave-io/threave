import { createContext } from 'react'

export const FileDirectory = createContext<{ current: { sessionID: string; path: string } } | null>(null)

export function fileLink(path: string) {
  const label = path.split('/').pop()!.replace(/[\\[\]*_~<>&!\x60|]/g, '\\$&')
  const target = path.split('/').map(encodeURIComponent).join('/').replaceAll('(', '%28').replaceAll(')', '%29')
  return '[@' + label + '](' + target + ')'
}

export type FileTag = { start: number; end: number; path: string; markdown: string }

// Keep Markdown in storage and on the wire. Only the textarea uses compact offsets.
export function displayDraft(markdown: string) {
  const tags: FileTag[] = []
  let text = ''
  let offset = 0
  for (const match of markdown.matchAll(/\[@(?:\\.|[^\]\\\n])+\]\((\/[^\s()]*)\)/g)) {
    let path: string
    try { path = decodeURIComponent(match[1]) } catch { continue }
    if (fileLink(path) !== match[0]) continue
    text += markdown.slice(offset, match.index)
    const start = text.length
    text += '@' + path.split('/').pop()
    tags.push({ start, end: text.length, path, markdown: match[0] })
    offset = match.index + match[0].length
  }
  text += markdown.slice(offset)

  // Preserve only untouched tags. Anchor the edit at the caret so identical
  // labels from different directories retain their own destinations.
  function edit(next: string, caret: number) {
    const oldEnd = text.length - (next.length - caret)
    let start = 0
    while (start < Math.min(caret, oldEnd) && text[start] === next[start]) start++
    for (const tag of tags.slice().reverse()) {
      const shift = tag.end <= start ? 0 : tag.start >= oldEnd ? caret - oldEnd : null
      if (shift === null) continue
      if (next.slice(tag.start + shift, tag.end + shift) !== text.slice(tag.start, tag.end)) continue
      next = next.slice(0, tag.start + shift) + tag.markdown + next.slice(tag.end + shift)
    }
    return next
  }
  return { text, tags, edit }
}
