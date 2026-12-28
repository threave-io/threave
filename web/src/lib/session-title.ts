// Only shorten an explicitly separated ticket title. Keep the full source
// for navigation, search, hover and assistive technology.
export function splitSessionTitle(title: string) {
  const match = title.match(/^([A-Z][A-Z0-9_]{0,11}-\d{1,8})\s+[·–—-]\s+(.+)$/u)
  if (!match) return { ticket: '', label: title || 'Untitled session' }
  return { ticket: match[1], label: match[2].split(' — ')[0].trim() || match[2] }
}
