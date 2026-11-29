import { expect, test } from 'claude-code/testing'
import { hasRules, stripTags } from '../hooks/user-files'

test('hasRules: header only is false', () => {
  expect(hasRules('RULES\n')).toBe(false)
})

test('hasRules: a numbered line is true', () => {
  expect(hasRules('RULES\n1. Ask.\n')).toBe(true)
})

test('hasRules: a decimal in prose is not a rule', () => {
  expect(hasRules('1.5 is not a rule')).toBe(false)
})

test('stripTags: trailing tag goes, bracket inside text stays', () => {
  expect(stripTags('RULES\n1. Quote ? * [ always. [CLAUDE.md]\n')).toBe('RULES\n1. Quote ? * [ always.')
})
