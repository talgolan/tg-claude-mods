import { expect, test } from 'claude-code/testing'
import { checkCard, extractUserMessages, hasRules, parseGuards, pathsIn, stripTags } from '../hooks/user-files'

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

const row = (o: unknown) => JSON.stringify(o)

test('extractUserMessages: typed prompts only, oldest first, no repeats', () => {
  const jsonl = [
    row({ type: 'user', message: { content: 'typed one' } }),
    row({ type: 'user', message: { content: [{ type: 'tool_result', content: 'big output' }] } }),
    row({ type: 'attachment', attachment: { text: 'RULES (every message)' } }),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } }),
    row({ type: 'permission-mode' }),
    row({ type: 'user', message: { content: [{ type: 'text', text: 'block text' }] } }),
    row({ type: 'user', message: { content: [{ type: 'text', text: 'mixed' }, { type: 'tool_result', content: 'x' }] } }),
    row({ type: 'user', message: { content: '   ' } }),
    '{"type":"user","message":{"content":"cut',
    row({ type: 'user', message: { content: 'typed one' } }),
  ].join('\n')

  expect(extractUserMessages(jsonl)).toEqual(['typed one', 'block text'])
})

const real = (p: string) => p === '/real/file.sh'
const kinds = (text: string) => checkCard(text, real).map(f => f.kind)

test('checkCard: a sound card has no findings, slash commands and brackets are not trouble', () => {
  const card = 'RULES\n1. Ask first.\n2. Run /real/file.sh before pushing. [CLAUDE.md]\n3. Use /rules:init and quote ? * [ always.\n'
  expect(checkCard(card, real)).toEqual([])
})

test('checkCard: numbering names the skipped number', () => {
  const f = checkCard('RULES\n1. A.\n2. B.\n4. C.\n', real)
  expect(f.map(x => x.kind)).toEqual(['numbering'])
  expect(f[0]?.message).toContain('3')
})

test('checkCard: a repeated number is a numbering finding', () => {
  expect(kinds('RULES\n1. A.\n1. B.\n')).toEqual(['numbering'])
})

test('checkCard: identical rules, however spaced or cased, are duplicates', () => {
  const f = checkCard('RULES\n1. Keep it small.\n2. keep  it SMALL. [x]\n', real)
  expect(f.map(x => [x.kind, x.rule])).toEqual([['duplicate', 2]])
})

test('checkCard: a path that does not exist is missing-path, one that does is fine', () => {
  const f = checkCard('RULES\n1. Run /nope/x.sh now.\n2. Run /real/file.sh now.\n', real)
  expect(f.map(x => [x.kind, x.rule])).toEqual([['missing-path', 1]])
  expect(f[0]?.message).toContain('/nope/x.sh')
})

test('checkCard: an unclosed tag is structure, a header-less card too', () => {
  expect(kinds('RULES\n1. Run it. [src\n')).toEqual(['structure'])
  expect(kinds('1. No header.\n')).toEqual(['structure'])
})

test('checkCard: over the budget is size and names the longest rules', () => {
  const f = checkCard(`RULES\n1. Short.\n2. ${'long '.repeat(900)}\n`, real)
  expect(f.map(x => x.kind)).toEqual(['size'])
  expect(f[0]?.message).toContain('rule 2')
})

test('checkCard: the deliberately bad card trips every check', () => {
  const bad = ['RULES', '1. Ask first.', '2. Keep it small.', '4. keep  it SMALL.', '5. Run /nope/x.sh [src', `6. ${'padding '.repeat(520)}`].join('\n')
  expect(kinds(bad).sort()).toEqual(['duplicate', 'missing-path', 'numbering', 'size', 'structure'])
})

test('pathsIn: absolute and home paths only, never slash commands or URLs', () => {
  expect(pathsIn('1. See /a/b.sh, ~/x, /rules:init, https://e.com/p and /code-review.').sort()).toEqual(['/a/b.sh', '~/x'])
})

test('extractUserMessages: skill bodies, command wrappers and task notes are not typed prompts', () => {
  const jsonl = [
    row({ type: 'user', isMeta: true, message: { content: [{ type: 'text', text: 'Base directory for this skill: /x' }] } }),
    row({ type: 'user', isMeta: true, message: { content: '<local-command-caveat>The command below was run directly</local-command-caveat>' } }),
    row({ type: 'user', message: { content: '<command-name>/plugin</command-name>' } }),
    row({ type: 'user', message: { content: '<local-command-stdout>Updated rules.</local-command-stdout>' } }),
    row({ type: 'user', message: { content: '<task-notification>agent finished</task-notification>' } }),
    row({ type: 'user', message: { content: 'please stop adding features' } }),
  ].join('\n')

  expect(extractUserMessages(jsonl)).toEqual(['please stop adding features'])
})

test('checkCard: a card with no numbered rules says what a rule looks like', () => {
  for (const text of ['RULES\n', 'RULES\n- Ask first.\n2) Keep it small.\n']) {
    const f = checkCard(text, real)
    expect(f.map(x => x.kind)).toEqual(['structure'])
    expect(f[0]?.message).toContain('1. ')
  }
})

test('checkCard: a mention of a rule that does not exist is a reference finding', () => {
  const f = checkCard('RULES\n1. Ask first.\n2. Commit only when asked (rule 9 excepted).\n', real)
  expect(f.map(x => [x.kind, x.rule])).toEqual([['reference', 2]])
  expect(f[0]?.message).toContain('rule 9')
})

test('checkCard: a mention of a rule that exists is fine', () => {
  expect(checkCard('RULES\n1. Ask first.\n2. Commit only when asked (rule 1 excepted).\n', real)).toEqual([])
})
