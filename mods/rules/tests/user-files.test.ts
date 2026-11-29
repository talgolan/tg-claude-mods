import { expect, test } from 'claude-code/testing'
import { hasRules, parseGuards, stripTags } from '../hooks/user-files'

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

test('parseGuards: empty text is no guards, no problem', () => {
  const g = parseGuards('')
  expect(g.enable.size).toBe(0)
  expect(g.problem).toBeUndefined()
})

test('parseGuards: a valid file', () => {
  const g = parseGuards('{"enable":["no-fable"],"browserPath":"/p/C"}')
  expect([...g.enable]).toEqual(['no-fable'])
  expect(g.browserPath).toBe('/p/C')
  expect(g.problem).toBeUndefined()
})

test('parseGuards: bad JSON, a string, and an array each give no guards and a problem', () => {
  for (const text of ['not json', '{"enable":"no-fable"}', '[]']) {
    const g = parseGuards(text)
    expect(g.enable.size).toBe(0)
    expect(g.problem).toBeDefined()
  }
})

test('parseGuards: an unknown name is dropped and named', () => {
  const g = parseGuards('{"enable":["x","no-fable"]}')
  expect([...g.enable]).toEqual(['no-fable'])
  expect(g.problem).toContain('x')
})
