// Run with `bun test mods/rules/checks`. Not a *.test.ts, so `claude plugin test`
// skips it: a test module there may import only code files and `claude-code`, and these tests
// read markdown from disk.
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { checkCard, hasRules } from '../hooks/user-files'

// The files these tests read are the plugin's own, next to the tests.
const root = import.meta.dir + '/../'
const read = (rel: string) => readFileSync(root + rel, 'utf8')
const commands = () => readdirSync(root + 'commands').filter(f => f.endsWith('.md')).map(f => f.slice(0, -3))

test('C1 help names every command that exists, and the files it points at', () => {
  const help = read('commands/help.md')

  expect(commands().sort()).toEqual(['audit', 'help', 'init', 'suggest'])
  for (const name of commands()) expect(help).toContain(`/rules:${name}`)
  expect(help).toContain('~/.claude/rules/card.txt')
  expect(help).toContain('guards.json')
})

test('C2 commands that can write ask first, show the whole card and back up', () => {
  for (const name of ['init', 'suggest', 'audit']) {
    const text = read(`commands/${name}.md`).toLowerCase()
    expect(text).toContain('show the full card')
    expect(text).toContain('backup')
    expect(text).toContain('unclear')
  }
})

test('C3 the shipped card is exactly the 12 generic rules, clean and within budget', () => {
  const card = read('card.md')

  expect(hasRules(card)).toBe(true)
  expect(card.match(/^\d+\. /gm)?.length).toBe(12)
  expect(card).not.toMatch(/ \[[^\]]*\]$/m)
  expect(card.length).toBeLessThan(4000)
  expect(checkCard(card, () => true)).toEqual([])
})

test('C4 suggest checks for a card before it asks to scan, so no approvals are wasted', () => {
  const text = read('commands/suggest.md')

  expect(text.indexOf('/rules:init')).toBeGreaterThan(-1)
  expect(text.indexOf('/rules:init')).toBeLessThan(text.indexOf('Scan your N most recent sessions'))
})

test('C5 commands that write say a new card applies from the next session or after /reload-plugins', () => {
  for (const name of ['init', 'suggest', 'audit']) {
    const text = read(`commands/${name}.md`)
    expect(text).toContain('/reload-plugins')
    expect(text.toLowerCase()).toContain('next session')
  }
})

test('C6 no command names the user card as card.md: Claude Code loads every .md in ~/.claude/rules itself', () => {
  for (const name of commands()) expect(read(`commands/${name}.md`)).not.toContain('~/.claude/rules/card.md')
})

test('C7 init gives the reason with each drop or edit it proposes', () => {
  expect(read('commands/init.md').toLowerCase()).toContain('reason')
})
