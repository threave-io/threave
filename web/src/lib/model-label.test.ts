import { modelChoices } from './model-label'

function labels(...names: string[]) {
  return modelChoices(names.map((display_name) => ({ display_name, model: display_name })))
    .map((choice) => choice.shortLabel)
}

test('shortens model families across providers while retaining variants and standalone names', () => {
  expect(labels(
    'Router/~deepseek/deepseek Flash Latest',
    'Router/~deepseek/deepseek Flash Latest:tee',
    'Router/~deepseek/deepseek V4 Flash Latest',
    'Router/~moonshotai/kimi Latest:tee',
    'Router/~anthropic/claude Sonnet Latest',
    'Other/Family Redwood',
    'Other/Family Cedar',
    'OpenAI/GPT 5.5',
    'OpenAI/GPT 5.5 Mini',
    'GPT-5 Mini',
  )).toEqual(['Flash', 'Flash:tee', 'V4 Flash', 'kimi:tee', 'Sonnet', 'Redwood', 'Cedar', 'GPT 5.5', 'GPT 5.5 Mini', 'GPT-5 Mini'])
})

test('keeps names distinct within each provider even when shortening would hide a difference', () => {
  expect(labels('A/~one/alpha Flash Latest', 'A/~one/beta Flash Latest', 'A/~two/beta Flash Latest'))
    .toEqual(['alpha Flash Latest', 'beta Flash Latest', 'Flash'])
  expect(labels('A/Flash', 'A/Flash Latest')).toEqual(['Flash', 'Flash Latest'])
})
