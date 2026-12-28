import { toolGroupSummary, toolSummary } from './tool-summary'

test('known reads have short labels and compound commands retain exact text', () => {
  expect(toolSummary('git status --short')).toBe('Checked Git status')
  expect(toolSummary('gh run view 32 --log-failed')).toBe('Read failed job logs')
  expect(toolSummary('cat logs/results.json')).toBe('Read results.json')
  for (const command of ['cat results.json | grep total', 'git log; echo next', 'git log && test', 'git diff > copy', 'git commit -am saved']) {
    expect(toolSummary(command)).toBe(command)
  }
})

test('group labels cover every command and leave mixed unknown activity neutral', () => {
  expect(toolGroupSummary(['git log', 'cat changelog', 'gh pr list', 'gh run view 1 --log-failed']))
    .toBe('Checked Git, files, pull requests, and CI logs')
  expect(toolGroupSummary(['git status', 'deploy'])).toBe('')
})
