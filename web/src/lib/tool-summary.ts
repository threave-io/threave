// Describe a small set of unambiguous, read-only command forms. Never
// infer success or external state from command text. Keep compound commands
// literal and retain the original event as the source of execution detail.
export function toolSummary(label: string) {
  if (/[;&|`$<>\n\r]/.test(label)) return label
  if (/^git status(?:\s+--(?:short|branch|porcelain(?:=v[12])?))*$/.test(label)) return 'Checked Git status'
  if (/^git log(?:\s|$)/.test(label)) return 'Read Git history'
  if (/^git diff(?:\s|$)/.test(label)) return 'Inspected Git diff'
  if (/^gh pr list(?:\s|$)/.test(label)) return 'Listed pull requests'
  if (/^gh run view \d+ --log-failed$/.test(label)) return 'Read failed job logs'
  const read = /^cat ([\w./-]+)$/.exec(label)
  if (read && !read[1].startsWith('-')) return 'Read ' + read[1].split('/').at(-1)
  return label
}

// Only describe a whole group when every command is recognized and complete.
export function toolGroupSummary(commands: string[]) {
  const topics = new Set<string>()
  for (const command of commands) {
    const summary = toolSummary(command)
    if (summary === command) return ''
    if (summary === 'Read failed job logs') topics.add('CI logs')
    else if (summary === 'Listed pull requests') topics.add('pull requests')
    else if (command.startsWith('cat ')) topics.add('files')
    else topics.add('Git')
  }
  return topics.size ? 'Checked ' + new Intl.ListFormat('en').format(topics) : ''
}
