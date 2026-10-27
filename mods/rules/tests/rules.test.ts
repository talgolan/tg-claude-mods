import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { guardFailed } from '../hooks/register'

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

// Engine stand-ins for tool calls and spawns. `size` is the next result's text length.
function tools(on: On) {
  const box = { size: 10, deny: false, spawned: [] as string[], toasts: [] as string[] }
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    box.toasts.push(e.text)
    return { value: undefined }
  })
  on('tool.call', () => (box.deny ? { deny: 'no' } : { result: {}, text: 'x'.repeat(box.size) }))
  on('agent.spawn', (_, e) => {
    box.spawned.push(e.prompt)
    return { model: 'opus', agentId: 'a1' }
  })
  return box
}

async function ready($: Engine, on: On) {
  disk(on, new Map([['card.md', CARD_MD]]))
  engine(on)
  const box = tools(on)
  await $.session.start(START)
  return box
}

const SPAWN = { tool_use_id: 't', prompt: 'task', description: 'd', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'opus', background: false, fork: false } as const

function hasCard(r: { context?: readonly string[] }): boolean {
  return (r.context ?? []).includes(CARD)
}

test('U2 card at subagent spawn, U2b no double card after it', async ($, on) => {
  const box = await ready($, on)

  await $.agent.spawn(SPAWN)
  const first = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })

  expect(box.spawned).toEqual([CARD + '\n\n' + 'task'])
  expect(hasCard(first)).toBe(false)
})

test('resumed spawn keeps its prompt and its count', async ($, on) => {
  const box = await ready($, on)
  box.size = 39_000
  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' }) // first call: card, count 0
  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' }) // count 39,000

  await $.agent.spawn({ ...SPAWN, prompt: 'wake', resume: { agentId: 'a1' } })
  box.size = 2_000
  const next = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })

  expect(box.spawned).toEqual(['wake'])
  expect(hasCard(next)).toBe(true)
})

test('U3 first call in a new loop gets the card, U4 not below threshold', async ($, on) => {
  const box = await ready($, on)

  const first = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
  box.size = 1_000
  const second = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })

  expect(hasCard(first)).toBe(true)
  expect(hasCard(second)).toBe(false)
})

test('U5 card on the call that crosses 40,000, not the next', async ($, on) => {
  const box = await ready($, on)
  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })

  box.size = 20_000
  const a = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
  const b = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
  box.size = 10
  const c = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })

  expect([hasCard(a), hasCard(b), hasCard(c)]).toEqual([false, true, false])
})

test('U6 counts are per loop', async ($, on) => {
  const box = await ready($, on)
  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
  box.size = 40_001
  const crossed = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })

  box.size = 10
  const other = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a2' })
  const again = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })

  expect([hasCard(crossed), hasCard(other), hasCard(again)]).toEqual([true, true, false])
})

test('U7 user message resets main only', async ($, on) => {
  const box = await ready($, on)
  await $.prompt.submit(SUBMIT)
  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
  box.size = 39_000
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })

  await $.prompt.submit(SUBMIT)
  box.size = 2_000
  const main = await $.tool.call({ tool: 'Bash', command: 'ls' })
  const a1 = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })

  expect(hasCard(main)).toBe(false)
  expect(hasCard(a1)).toBe(true)
})

test('U8 a denied call carries no card and adds nothing', async ($, on) => {
  const box = await ready($, on)
  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })

  box.deny = true
  const denied = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
  box.deny = false
  box.size = 39_999
  const after = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })

  expect(denied.context).toBeUndefined()
  expect(hasCard(after)).toBe(false)
})

test('U16 count read from state survives a reload', async ($, on) => {
  // What a previous load of the module left in $.state before the reload.
  // Seeded once; later reads go to the kit's own state so update's ifVersion write lands.
  let seeded = false
  on('state.get', (_, e, next) => {
    if (e.key !== 'chars' || seeded) return next(e)
    seeded = true
    return { value: { value: { a1: 39_000 }, version: 0 } }
  })
  const box = await ready($, on)

  // An unset count would inject here; a count read from state (39,010) does not.
  const small = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
  box.size = 2_000
  const crossing = await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })

  expect(hasCard(small)).toBe(false)
  expect(hasCard(crossing)).toBe(true)
})

const BROWSER_DENY = 'rules 18: no browser automation on this machine. Verify with tests, logs or HTTP requests instead.'
const FABLE_DENY = 'rules 19: never the fable alias. Use model opus or sonnet.'

// Records whether the engine stand-in ran, so a deny is shown to stop the call.
function bash(on: On) {
  const ran: string[] = []
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', (_, e) => {
    ran.push(String(e.tool === 'Bash' ? e.command : e.tool))
    return { result: {}, text: 'ok' }
  })
  return ran
}

const BLOCKED = [
  'playwright test',
  'bunx playwright --version',
  'npx --yes puppeteer',
  'ls && gsd-browser open x',
  'echo a | chrome-devtools',
  '  playwright',
]
const ALLOWED = ['bun run build', 'rg playwright src/', 'bun add puppeteer', 'env X=1 playwright']

test('U9 browser commands are denied before they run', async ($, on) => {
  disk(on, new Map([['card.md', CARD_MD]]))
  engine(on)
  const ran = bash(on)
  await $.session.start(START)

  for (const command of BLOCKED) {
    const r = await $.tool.call({ tool: 'Bash', command })
    expect(r).toEqual({ deny: BROWSER_DENY })
  }
  expect(ran).toEqual([])
})

test('U10 other commands pass', async ($, on) => {
  disk(on, new Map([['card.md', CARD_MD]]))
  engine(on)
  const ran = bash(on)
  await $.session.start(START)

  for (const command of ALLOWED) await $.tool.call({ tool: 'Bash', command })

  expect(ran).toEqual(ALLOWED)
})

test('U17b browser block holds with card.md missing', async ($, on) => {
  disk(on, new Map())
  engine(on)
  const ran = bash(on)
  await $.session.start(START)

  const r = await $.tool.call({ tool: 'Bash', command: 'playwright test' })

  expect(r).toEqual({ deny: BROWSER_DENY })
  expect(ran).toEqual([])
})

test('U11 fable spawn denied, U12 opus passes', async ($, on) => {
  const box = await ready($, on)

  // Measured: a test's $.agent.spawn resolves { deny } rather than rejecting.
  const fable = await $.agent.spawn({ ...SPAWN, model: 'fable' })
  expect(fable).toEqual({ deny: FABLE_DENY })
  const opus = await $.agent.spawn({ ...SPAWN, model: 'opus' })

  expect(box.spawned.length).toBe(1)
  expect(opus.agentId).toBe('a1')
})

test('U9b guard handler fails closed', () => {
  const e = { tool: 'Bash', command: 'x' }
  const open = Object.assign(() => 'passed', { called: false })
  const done = Object.assign(() => 'replayed', { called: true })

  expect(guardFailed(undefined as never, e as never, open as never)).toEqual({ deny: 'rules: guard failed' })
  expect(guardFailed(undefined as never, e as never, done as never)).toBe('replayed')
})
