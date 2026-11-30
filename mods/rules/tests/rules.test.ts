import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { guardFailed } from '../hooks/register'

// Hand-written expectations: the card as the mod must inject it, tags stripped.
const CARD_MD = 'RULES\n1. Ask. [CLAUDE.md]\n'
const CARD = 'RULES\n1. Ask.'

// An in-memory disk under `$.fs`: a path missing from the map rejects, as a missing file does.
// A key with a slash matches the exact path. A bare key matches by basename, but never for a
// path under the test's home, so a user card and a shipped card can both be named card.md.
const HOME = '/home/u'
const USER_CARD = `${HOME}/.claude/rules/card.txt`
const LOG = `${HOME}/.claude/rules/coverage.jsonl`
const GUARDS = `${HOME}/.claude/rules/guards.json`
const CHROMIUM = '/Applications/Chromium.app/Contents/MacOS/Chromium'
const GUARDS_ON = JSON.stringify({ enable: ['no-fable', 'browser-chromium'], browserPath: CHROMIUM })
function disk(on: On, files: Map<string, string>, writes: string[] = []) {
  on('fs.read', (_, e) => {
    const text = files.get(e.path) ?? (e.path.startsWith(`${HOME}/`) ? undefined : files.get(e.path.replace(/.*\//, '')))
    return text === undefined ? { deny: `ENOENT: ${e.path}` } : { value: text }
  })
  on('fs.exists', (_, e) => ({ value: files.has(e.path) || (!e.path.startsWith(`${HOME}/`) && files.has(e.path.replace(/.*\//, ''))) }))
  on('fs.write', (_, e) => {
    writes.push(e.path)
    files.set(e.path.startsWith(`${HOME}/`) ? e.path : e.path.replace(/.*\//, ''), e.text)
    return { value: undefined }
  })
}

// `home` null stands for HOME unset.
// The store starts with the first-run offer already shown, so tests that are not about the offer see a bare card.
function engine(on: On, home: string | null = HOME, store = new Map<string, unknown>([['offered', true]])) {
  on('env.get', () => ({ value: home ?? undefined }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__rules__${e.name}` } }))
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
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

test('U18b a [ inside rule text is kept, only the trailing tag goes', async ($, on) => {
  disk(on, new Map([['card.md', 'RULES\n1. Quote ? * [ always. [CLAUDE.md]\n']]))
  engine(on)
  await $.session.start(START)

  const r = await $.prompt.submit(SUBMIT)

  expect(r.context?.some(c => c.includes('1. Quote ? * [ always.') && !c.includes('CLAUDE.md'))).toBe(true)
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

test('U20 user card wins over the shipped card', async ($, on) => {
  disk(on, new Map([[USER_CARD, 'RULES\n1. Mine.\n'], ['card.md', CARD_MD]]))
  engine(on)
  await $.session.start(START)

  const r = await $.prompt.submit(SUBMIT)

  expect(r.context).toEqual(['RULES\n1. Mine.'])
})

test('U21 missing user card falls back to the shipped card', async ($, on) => {
  disk(on, new Map([['card.md', CARD_MD]]))
  engine(on)
  await $.session.start(START)

  const r = await $.prompt.submit(SUBMIT)

  expect(r.context).toEqual([CARD])
})

test('U22 HOME unset: shipped card, one toast naming HOME', async ($, on) => {
  disk(on, new Map([['card.md', CARD_MD]]))
  engine(on, null)
  const toasts: string[] = []
  on('ui.toast', (_, e) => { toasts.push(e.text); return { value: undefined } })
  await $.session.start(START)

  const r = await $.prompt.submit(SUBMIT)

  expect(r.context).toEqual([CARD])
  expect(toasts.length).toBe(1)
  expect(toasts[0]).toContain('HOME')
})

test('U23 a user card with no rules injects nothing and says so', async ($, on) => {
  disk(on, new Map([[USER_CARD, 'RULES\n'], ['card.md', CARD_MD]]))
  engine(on)
  const status: (string | undefined)[] = []
  on('ui.status', (_, e) => { status.push(e.text); return { value: undefined } })
  await $.session.start(START)

  const r = await $.prompt.submit(SUBMIT)

  expect(r.context ?? []).toEqual([])
  expect(status.some(s => s?.includes('has no rules'))).toBe(true)
})

// A file that is there but cannot be read: not the same as no file.
function unreadable(on: On, path: string, others: Map<string, string>) {
  on('fs.exists', (_, e) => ({ value: e.path === path || others.has(e.path.replace(/.*\//, '')) }))
  on('fs.read', (_, e) => {
    const text = e.path === path ? undefined : others.get(e.path.replace(/.*\//, ''))
    return text === undefined ? { deny: `EACCES: ${e.path}` } : { value: text }
  })
}

test('U25 a user card that exists but cannot be read injects nothing, says so, makes no offer', async ($, on) => {
  const store = new Map<string, unknown>()
  unreadable(on, USER_CARD, new Map([['card.md', CARD_MD]]))
  engine(on, HOME, store)
  const status: (string | undefined)[] = []
  on('ui.status', (_, e) => { status.push(e.text); return { value: undefined } })
  await $.session.start(START)

  const r = await $.prompt.submit(SUBMIT)

  expect(r.context ?? []).toEqual([])
  expect(status.some(s => s?.includes('could not be read'))).toBe(true)
  expect(store.has('offered')).toBe(false)
})

test('G7 a guards.json that exists but cannot be read: no guards, one toast saying so', async ($, on) => {
  unreadable(on, GUARDS, new Map([['card.md', CARD_MD]]))
  engine(on)
  const toasts = toastsOf(on)
  on('tool.call', () => ({ result: {}, text: 'ok' }))
  await $.session.start(START)

  expect(denyOf(await $.tool.call({ tool: 'Bash', command: 'playwright test' }))).toBeUndefined()
  expect(toasts.length).toBe(1)
  expect(toasts[0]).toContain('guards.json could not be read')
})

test('U24 session start never writes the card or guards file', async ($, on) => {
  const writes: string[] = []
  disk(on, new Map([[USER_CARD, 'RULES\n1. Mine.\n'], ['card.md', CARD_MD]]), writes)
  engine(on)
  await $.session.start(START)

  expect(writes.filter(p => /card\.md$|guards\.json$/.test(p))).toEqual([])
})

test('U24b an ignored offer and a reload leave the user card and guards file untouched', async ($, on) => {
  const writes: string[] = []
  const files = new Map([[USER_CARD, 'RULES\n1. Mine.\n'], [GUARDS, GUARDS_ON], ['card.md', CARD_MD]])
  disk(on, files, writes)
  engine(on, HOME, new Map())
  await $.session.start(START)
  await $.prompt.submit(SUBMIT)
  await $.prompt.submit(SUBMIT)

  expect(writes.filter(p => /card\.txt$|guards\.json$/.test(p))).toEqual([])
  expect(files.get(USER_CARD)).toBe('RULES\n1. Mine.\n')
})

test('U24c a plugin update replaces the shipped card and leaves the user card byte-equal', async ($, on) => {
  const writes: string[] = []
  const files = new Map([[USER_CARD, 'RULES\n1. Mine.\n'], ['card.md', CARD_MD]])
  disk(on, files, writes)
  engine(on)
  await $.session.start(START)
  files.set('card.md', 'RULES\n1. A new shipped rule.\n')
  await $.session.start(START)

  expect(files.get(USER_CARD)).toBe('RULES\n1. Mine.\n')
  expect(writes.filter(p => /card\.txt$|guards\.json$/.test(p))).toEqual([])
  expect((await $.prompt.submit(SUBMIT)).context).toEqual(['RULES\n1. Mine.'])
})

const OFFER = 'rules: this user has no rules file of their own yet. Tell them once, in one sentence, that /rules:init builds one by interview and /rules:help explains the mod. Do not start the interview unless they ask.'

function toastsOf(on: On) {
  const toasts: string[] = []
  on('ui.toast', (_, e) => { toasts.push(e.text); return { value: undefined } })
  return toasts
}

test('F1 first run: the offer rides on the first prompt once, one toast', async ($, on) => {
  const store = new Map<string, unknown>()
  disk(on, new Map([['card.md', CARD_MD]]))
  engine(on, HOME, store)
  const toasts = toastsOf(on)
  await $.session.start(START)

  const first = await $.prompt.submit(SUBMIT)
  const second = await $.prompt.submit(SUBMIT)

  expect(first.context).toEqual([CARD, OFFER])
  expect(second.context).toEqual([CARD])
  expect(toasts.length).toBe(1)
  expect(toasts[0]).toContain('/rules:init')
  expect(store.get('offered')).toBe(true)
})

test('F2 offer already shown: no offer, no toast', async ($, on) => {
  disk(on, new Map([['card.md', CARD_MD]]))
  engine(on)
  const toasts = toastsOf(on)
  await $.session.start(START)

  const r = await $.prompt.submit(SUBMIT)

  expect(r.context).toEqual([CARD])
  expect(toasts).toEqual([])
})

test('F3 user card present: no offer and the flag stays unset', async ($, on) => {
  const store = new Map<string, unknown>()
  disk(on, new Map([[USER_CARD, 'RULES\n1. Mine.\n'], ['card.md', CARD_MD]]))
  engine(on, HOME, store)
  await $.session.start(START)

  const r = await $.prompt.submit(SUBMIT)

  expect(r.context).toEqual(['RULES\n1. Mine.'])
  expect(store.has('offered')).toBe(false)
})

test('F4 shipped defaults changed: one toast, version stored; nothing with a user card', async ($, on) => {
  const store = new Map<string, unknown>([['offered', true], ['shippedVersion', '0.2.0']])
  disk(on, new Map([['card.md', CARD_MD], ['plugin.json', '{"version":"0.3.0"}']]))
  engine(on, HOME, store)
  const toasts = toastsOf(on)
  await $.session.start(START)

  expect(toasts.length).toBe(1)
  expect(toasts[0]).toContain('0.3.0')
  expect(toasts[0]).toContain('/rules:init')
  expect(store.get('shippedVersion')).toBe('0.3.0')
})

test('F4b first ever run stores the version without a toast; a user card is never told', async ($, on) => {
  const empty = new Map<string, unknown>([['offered', true]])
  disk(on, new Map([['card.md', CARD_MD], ['plugin.json', '{"version":"0.3.0"}']]))
  engine(on, HOME, empty)
  const toasts = toastsOf(on)
  await $.session.start(START)
  expect(toasts).toEqual([])
  expect(empty.get('shippedVersion')).toBe('0.3.0')
})

test('F4c a user card is never told about shipped changes', async ($, on) => {
  const store = new Map<string, unknown>([['offered', true], ['shippedVersion', '0.2.0']])
  disk(on, new Map([[USER_CARD, 'RULES\n1. Mine.\n'], ['card.md', CARD_MD], ['plugin.json', '{"version":"0.3.0"}']]))
  engine(on, HOME, store)
  const toasts = toastsOf(on)
  await $.session.start(START)

  expect(toasts).toEqual([])
  expect(store.get('shippedVersion')).toBe('0.2.0')
})

test('F5 the log lives in the user folder', async ($, on) => {
  const writes: string[] = []
  on('clock.now', () => ({ value: T0 }))
  disk(on, new Map([['card.md', CARD_MD]]), writes)
  engine(on)
  await $.session.start(START)
  await $.prompt.submit(SUBMIT)

  expect(writes).toContain(LOG)
})

test('F5b without HOME the log stays in the plugin root', async ($, on) => {
  const writes: string[] = []
  on('clock.now', () => ({ value: T0 }))
  disk(on, new Map([['card.md', CARD_MD]]), writes)
  engine(on, null)
  await $.session.start(START)
  await $.prompt.submit(SUBMIT)

  const log = writes.find(p => p.endsWith('coverage.jsonl'))
  expect(log).toBeDefined()
  expect(log).not.toContain('/home/u/')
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

async function ready($: Engine, on: On, guards?: string) {
  const files = new Map([['card.md', CARD_MD]])
  if (guards !== undefined) files.set(GUARDS, guards)
  disk(on, files)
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

const BROWSER_DENY = `browser automation runs only through gsd-browser with --browser-path ${CHROMIUM} on every call; never another browser tool.`
const FABLE_DENY = 'the fable model alias is blocked by your guards.json.'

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
  // gsd-browser is allowed only with the exact Chromium.app path on that call.
  'gsd-browser snapshot',
  'gsd-browser daemon stop',
  'gsd-browser --browser-path "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" navigate x',
  'gsd-browser --browser-path /Applications/Google-Chrome/Chromium navigate x',
  'gsd-browser --browser-path /Applications/Chromium.app/Contents/MacOS/Chromium-evil navigate x',
  'gsd-browser --browser-path /Applications/Chromium.app/Contents/MacOS/Chromium navigate x && playwright test',
  'gsd-browser navigate --browser-path',
]
const ALLOWED = [
  'bun run build',
  'rg playwright src/',
  'bun add puppeteer',
  'env X=1 playwright',
  `gsd-browser --browser-path ${CHROMIUM} navigate https://example.com`,
  `gsd-browser --browser-path=${CHROMIUM} snapshot`,
  `gsd-browser --session s1 --browser-path ${CHROMIUM} screenshot --full-page`,
  `gsd-browser click-ref @v1:e2 --browser-path ${CHROMIUM}`,
]

test('U9 browser commands are denied before they run', async ($, on) => {
  disk(on, new Map([['card.md', CARD_MD], [GUARDS, GUARDS_ON]]))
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
  disk(on, new Map([['card.md', CARD_MD], [GUARDS, GUARDS_ON]]))
  engine(on)
  const ran = bash(on)
  await $.session.start(START)

  for (const command of ALLOWED) await $.tool.call({ tool: 'Bash', command })

  expect(ran).toEqual(ALLOWED)
})

test('U17b browser block holds with card.md missing', async ($, on) => {
  disk(on, new Map([[GUARDS, GUARDS_ON]]))
  engine(on)
  const ran = bash(on)
  await $.session.start(START)

  const r = await $.tool.call({ tool: 'Bash', command: 'playwright test' })

  expect(r).toEqual({ deny: BROWSER_DENY })
  expect(ran).toEqual([])
})

test('U11 fable spawn denied, U12 opus passes', async ($, on) => {
  const box = await ready($, on, GUARDS_ON)

  // Measured: a test's $.agent.spawn resolves { deny } rather than rejecting.
  const fable = await $.agent.spawn({ ...SPAWN, model: 'fable' })
  expect(fable).toEqual({ deny: FABLE_DENY })
  const opus = await $.agent.spawn({ ...SPAWN, model: 'opus' })

  expect(box.spawned.length).toBe(1)
  expect(opus.agentId).toBe('a1')
})

const denyOf = (r: unknown) => (r as { deny?: string }).deny

test('G1 no guards.json: nothing is blocked', async ($, on) => {
  await ready($, on)

  expect(denyOf(await $.tool.call({ tool: 'Bash', command: 'playwright test' }))).toBeUndefined()
  expect(denyOf(await $.tool.call({ tool: 'Bash', command: 'gsd-browser open x' }))).toBeUndefined()
  expect((await $.agent.spawn({ ...SPAWN, model: 'fable' })).agentId).toBe('a1')
})

test('G2 no-fable on: fable denied, sonnet passes, browser guard stays off', async ($, on) => {
  await ready($, on, JSON.stringify({ enable: ['no-fable'] }))

  expect(await $.agent.spawn({ ...SPAWN, model: 'fable' })).toEqual({ deny: FABLE_DENY })
  expect((await $.agent.spawn({ ...SPAWN, model: 'sonnet' })).agentId).toBe('a1')
  expect(denyOf(await $.tool.call({ tool: 'Bash', command: 'playwright test' }))).toBeUndefined()
})

test('G3 browser-chromium with a browserPath uses that path', async ($, on) => {
  await ready($, on, JSON.stringify({ enable: ['browser-chromium'], browserPath: '/p/Chromium' }))
  const deny = 'browser automation runs only through gsd-browser with --browser-path /p/Chromium on every call; never another browser tool.'

  expect(await $.tool.call({ tool: 'Bash', command: 'playwright test' })).toEqual({ deny })
  expect(await $.tool.call({ tool: 'Bash', command: 'gsd-browser open x' })).toEqual({ deny })
  expect(denyOf(await $.tool.call({ tool: 'Bash', command: 'gsd-browser open x --browser-path /p/Chromium' }))).toBeUndefined()
})

test('G4 browser-chromium without a browserPath stays off and toasts once', async ($, on) => {
  const box = await ready($, on, JSON.stringify({ enable: ['browser-chromium'] }))

  expect(denyOf(await $.tool.call({ tool: 'Bash', command: 'playwright test' }))).toBeUndefined()
  expect(box.toasts.length).toBe(1)
  expect(box.toasts[0]).toContain('browserPath')
})

test('G5 invalid guards.json: no guards, one toast', async ($, on) => {
  const box = await ready($, on, 'not json')

  expect(denyOf(await $.tool.call({ tool: 'Bash', command: 'playwright test' }))).toBeUndefined()
  expect((await $.agent.spawn({ ...SPAWN, model: 'fable' })).agentId).toBe('a1')
  expect(box.toasts.length).toBe(1)
})

test('G6 deny text carries no rule number', async ($, on) => {
  await ready($, on, GUARDS_ON)

  const browser = denyOf(await $.tool.call({ tool: 'Bash', command: 'playwright test' }))
  const fable = denyOf(await $.agent.spawn({ ...SPAWN, model: 'fable' }))

  expect(browser).toBeDefined()
  expect(fable).toBeDefined()
  expect(browser).not.toMatch(/\brules? \d+/i)
  expect(fable).not.toMatch(/\brules? \d+/i)
})

test('U9b guard handler fails closed', () => {
  const e = { tool: 'Bash', command: 'x' }
  const open = Object.assign(() => 'passed', { called: false })
  const done = Object.assign(() => 'replayed', { called: true })

  expect(guardFailed(undefined as never, e as never, open as never)).toEqual({ deny: 'rules: guard failed' })
  expect(guardFailed(undefined as never, e as never, done as never)).toBe('replayed')
})

const T0 = Date.UTC(2026, 9, 27, 12, 0, 0) // 2026-10-27T12:00:00.000Z

async function logged($: Engine, on: On, log?: string) {
  const files = new Map([['card.md', CARD_MD]])
  if (log !== undefined) files.set(LOG, log)
  on('clock.now', () => ({ value: T0 }))
  disk(on, files)
  engine(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  const box = tools(on)
  await $.session.start(START)
  const lines = () => (files.get(LOG) ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l))
  return { box, files, lines }
}

function end(turnId: string, agentId?: string) {
  return { answer: '', durationMs: 1, isAborted: false, turnId, agentId, reason: 'answer' } as const
}

test('U13 path-2 loop: card line, then turn line with one call before the card', async ($, on) => {
  const { box, lines } = await logged($, on)

  await $.turn.start({ text: '', turnId: 't1', agentId: 'a1' })
  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
  await $.turn.complete(end('t1', 'a1'))

  expect(lines()).toEqual([
    { t: '2026-10-27T12:00:00.000Z', event: 'card', loop: 'a1', path: 'tool', chars: 10 },
    { t: '2026-10-27T12:00:00.000Z', event: 'turn', loop: 'a1', turnId: 't1', card: true, callsBeforeCard: 1, uncovered: false },
  ])
  expect(box.toasts).toEqual(['rules: loop a1 ran 1 tool call(s) before the card'])
})

test('U13b spawned loop: no calls before the card, no toast', async ($, on) => {
  const { box, lines } = await logged($, on)

  await $.agent.spawn(SPAWN)
  await $.turn.start({ text: 'task', turnId: 't1', agentId: 'a1' })
  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
  await $.turn.complete(end('t1', 'a1'))

  expect(lines().map(l => [l.event, l.path ?? l.callsBeforeCard])).toEqual([['card', 'spawn'], ['turn', 0]])
  expect(box.toasts).toEqual([])
})

test('U14 uncovered loop flagged and toasted', async ($, on) => {
  const { box, lines } = await logged($, on)

  await $.turn.start({ text: '', turnId: 't3', agentId: 'a3' })
  await $.turn.complete(end('t3', 'a3'))

  expect(lines()).toEqual([
    { t: '2026-10-27T12:00:00.000Z', event: 'turn', loop: 'a3', turnId: 't3', card: false, callsBeforeCard: 0, uncovered: true },
  ])
  expect(box.toasts).toEqual(['rules: loop a3 ended without the card'])
})

test('main loop turn after a user message is covered', async ($, on) => {
  const { lines } = await logged($, on)

  await $.prompt.submit(SUBMIT)
  await $.turn.start({ text: 'hi', turnId: 'm1' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.turn.complete(end('m1'))

  const turn = lines().find(l => l.event === 'turn')
  expect([turn.loop, turn.card, turn.callsBeforeCard, turn.uncovered]).toEqual(['main', true, 0, false])
})

test('U15b first write with no file, Focus 5 end with no start heard', async ($, on) => {
  const { files } = await logged($, on)

  await $.turn.complete(end('t4', 'a4'))

  expect(files.get(LOG)?.split('\n')).toEqual([
    '{"t":"2026-10-27T12:00:00.000Z","event":"turn","loop":"a4","turnId":"t4","card":false,"callsBeforeCard":0,"uncovered":true}',
    '',
  ])
})

test('U15 log keeps the newest 2,000 lines', async ($, on) => {
  const seed = Array.from({ length: 2000 }, (_, i) => `{"n":${i + 1}}`).join('\n') + '\n'
  const { lines } = await logged($, on, seed)

  await $.turn.complete(end('t5', 'a5'))

  const all = lines()
  expect(all.length).toBe(2000)
  expect(all[0]).toEqual({ n: 2 })
  expect(all[1999].loop).toBe('a5')
})

test('Focus 4 log without a trailing newline', async ($, on) => {
  const { lines } = await logged($, on, '{"n":1}')

  await $.turn.complete(end('t6', 'a6'))

  expect(lines().length).toBe(2)
})

test('parallel turn ends both land', async ($, on) => {
  const { lines } = await logged($, on)

  await Promise.all([$.turn.complete(end('p1', 'b1')), $.turn.complete(end('p2', 'b2'))])

  expect(lines().map(l => l.loop).sort()).toEqual(['b1', 'b2'])
})
