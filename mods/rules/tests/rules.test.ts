import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

// Hand-written expectations: the card as the mod must inject it, tags stripped.
const CARD_MD = 'RULES\n1. Ask. [CLAUDE.md]\n'
const CARD = 'RULES\n1. Ask.'

// An in-memory disk under `$.fs`: a path missing from the map rejects, as a missing file does.
function disk(on: On, files: Map<string, string>) {
  on('fs.read', (_, e) => {
    const text = files.get(e.path.replace(/.*\//, ''))
    return text === undefined ? { deny: `ENOENT: ${e.path}` } : { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path.replace(/.*\//, ''), e.text)
    return { value: undefined }
  })
}

function engine(on: On) {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text, context: e.context }))
}

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
const SUBMIT = { text: 'hi', wait: false, origin: { kind: 'composer' } } as const

test('U1 card on every user message', async ($, on) => {
  disk(on, new Map([['card.md', CARD_MD]]))
  engine(on)
  await $.session.start(START)

  const first = await $.prompt.submit(SUBMIT)
  const second = await $.prompt.submit(SUBMIT)

  expect(first.context).toContain(CARD)
  expect(second.context).toContain(CARD)
})

test('U18 source tags stripped', async ($, on) => {
  disk(on, new Map([['card.md', CARD_MD]]))
  engine(on)
  await $.session.start(START)

  const r = await $.prompt.submit(SUBMIT)

  expect(r.context?.some(c => c.includes('[CLAUDE.md]'))).toBe(false)
})

test('CRLF card and trailing blank lines', async ($, on) => {
  disk(on, new Map([['card.md', 'RULES\r\n1. Ask. [x]\r\n\r\n']]))
  engine(on)
  await $.session.start(START)

  const r = await $.prompt.submit(SUBMIT)

  expect(r.context).toEqual(['RULES\n1. Ask.'])
})

test('U17 missing card is loud', async ($, on) => {
  disk(on, new Map())
  engine(on)
  const toasts: string[] = []
  const status: (string | undefined)[] = []
  on('ui.toast', (_, e) => { toasts.push(e.text); return { value: undefined } })
  on('ui.status', (_, e) => { status.push(e.text); return { value: undefined } })
  await $.session.start(START)

  const r = await $.prompt.submit(SUBMIT)

  expect(r.context ?? []).toEqual([])
  expect(toasts.length).toBe(1)
  expect(toasts[0]).toContain('card.md')
  expect(status).toEqual(['rules: card.md missing, no rules injected'])
})
