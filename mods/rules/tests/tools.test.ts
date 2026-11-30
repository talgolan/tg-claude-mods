import { expect, test } from 'claude-code/testing'
import { answer, checkUserCard, declareTools, recentUserMessages, scanGate } from '../hooks/tools'

const PROJECTS = '/home/u/.claude/projects'
const entry = (name: string, size = 0, mtimeMs = 1, kind: 'file' | 'dir' = 'file') => ({ name, kind, size, mtimeMs, isLink: false })
const user = (text: string) => JSON.stringify({ type: 'user', message: { content: text } })

// Stubs only the boundaries the tool touches: env, a projects tree on disk, and tool registration.
function fake(dirs: Map<string, ReturnType<typeof entry>[]>, files: Map<string, string>, home: string | null = '/home/u') {
  const registered: { name: string; isDeferred?: boolean; inputSchema: Record<string, unknown> }[] = []
  const reads: string[] = []
  const $ = {
    env: { get: async () => home ?? undefined },
    session: { id: async () => 'cur' },
    fs: {
      exists: async (p: string) => files.has(p),
      list: async (p: string) => dirs.get(p) ?? Promise.reject(new Error(`ENOENT: ${p}`)),
      read: async (p: string, o?: { offset?: number; length?: number }) => {
        reads.push(p)
        const text = files.get(p)
        if (text === undefined) throw new Error(`ENOENT: ${p}`)
        const from = o?.offset ?? 0
        return text.slice(from, o?.length === undefined ? undefined : from + o.length)
      },
    },
    tool: { register: async (spec: (typeof registered)[number]) => { registered.push(spec) } },
  } as never
  return { $, registered, reads }
}

function twoProjects() {
  const s1 = user('first A')
  const s2 = user('second A')
  const s3 = user('third B')
  const dirs = new Map([
    [PROJECTS, [entry('projA', 0, 1, 'dir'), entry('projB', 0, 1, 'dir')]],
    [`${PROJECTS}/projA`, [entry('s1.jsonl', s1.length, 100), entry('s2.jsonl', s2.length, 300), entry('notes.txt', 5, 999)]],
    [`${PROJECTS}/projB`, [entry('s3.jsonl', s3.length, 200)]],
  ])
  const files = new Map([[`${PROJECTS}/projA/s1.jsonl`, s1], [`${PROJECTS}/projA/s2.jsonl`, s2], [`${PROJECTS}/projB/s3.jsonl`, s3]])
  return { dirs, files }
}

test('T1 the newest N sessions across projects, newest first', async () => {
  const { dirs, files } = twoProjects()

  const text = await recentUserMessages(fake(dirs, files).$, 2)

  expect(text).toContain('## projA / s2 / 1970-01-01T00:00:00.300Z')
  expect(text).toContain('## projB / s3 / 1970-01-01T00:00:00.200Z')
  expect(text.indexOf('second A')).toBeLessThan(text.indexOf('third B'))
  expect(text).not.toContain('first A')
})

test('T2 no projects folder: a plain answer, no throw', async () => {
  expect(await recentUserMessages(fake(new Map(), new Map()).$, 5)).toBe('no sessions found')
})

test('T2b HOME unset says so', async () => {
  expect(await recentUserMessages(fake(new Map(), new Map(), null).$, 5)).toBe('no sessions found (HOME is not set)')
})

test('T3 an answer over the cap ends in [truncated]', async () => {
  const big = user('x'.repeat(70_000))
  const dirs = new Map([[PROJECTS, [entry('p', 0, 1, 'dir')]], [`${PROJECTS}/p`, [entry('s.jsonl', big.length, 5)]]])

  const text = await recentUserMessages(fake(dirs, new Map([[`${PROJECTS}/p/s.jsonl`, big]])).$, 5)

  expect(text.length).toBeLessThanOrEqual(60_000 + '[truncated]'.length)
  expect(text.endsWith('[truncated]')).toBe(true)
})

test('T4 a file larger than one chunk is read in ranges and every message comes back', async () => {
  const body = [user('alpha'), user('bravo'), user('charlie')].join('\n')
  const dirs = new Map([[PROJECTS, [entry('p', 0, 1, 'dir')]], [`${PROJECTS}/p`, [entry('s.jsonl', body.length, 5)]]])

  const text = await recentUserMessages(fake(dirs, new Map([[`${PROJECTS}/p/s.jsonl`, body]])).$, 1, 25)

  for (const word of ['alpha', 'bravo', 'charlie']) expect(text).toContain(word)
})

test('T5 declareTools registers both tools with their schemas in the prompt', async () => {
  const { $, registered } = fake(new Map(), new Map())

  await declareTools($)

  expect(registered.map(s => s.name).sort()).toEqual(['check_card', 'recent_user_messages'])
  expect(registered.every(s => s.isDeferred === false)).toBe(true)
  expect(JSON.stringify(registered.find(s => s.name === 'recent_user_messages')?.inputSchema)).toContain('count')
})

const USER_CARD = '/home/u/.claude/rules/card.txt'

test('T6 check_card with no user card says so', async () => {
  expect(await checkUserCard(fake(new Map(), new Map()).$)).toBe('no user card; nothing to check')
})

test('T7 check_card lists findings as "rule n: kind: message", resolving ~ against HOME', async () => {
  const card = 'RULES\n1. Run /nope/x.sh now.\n2. Read ~/.claude/real.md first.\n'
  const text = await checkUserCard(fake(new Map(), new Map([[USER_CARD, card], ['/home/u/.claude/real.md', 'x']])).$)

  expect(text).toBe('rule 1: missing-path: /nope/x.sh does not exist')
})

test('T8 check_card on a sound card', async () => {
  const text = await checkUserCard(fake(new Map(), new Map([[USER_CARD, 'RULES\n1. Ask first.\n']])).$)

  expect(text).toBe('no mechanical problems')
})

test('T9 a tool answer carries a string result, which the engine requires for a registered tool', () => {
  expect(typeof answer('hi').result).toBe('string')
  expect(answer('hi').text).toBe('hi')
})

test('T10 check_card on a card that exists but cannot be read says so, not "no user card"', async () => {
  const { $ } = fake(new Map(), new Map([[USER_CARD, 'x']]))
  ;($ as { fs: { read: unknown } }).fs.read = async () => { throw new Error('EACCES') }

  expect(await checkUserCard($)).toBe('your card.txt exists but could not be read')
})

test('T11 the scan tool is gated: the engine asks the person before it runs', () => {
  const gate = scanGate()

  expect(gate.decision).toBe('ask')
  expect(gate.reason).toContain('every project')
})

test('T12 the session running the scan is never read: it would read itself', async () => {
  const cur = user('this very session')
  const old = user('an older session')
  const dirs = new Map([[PROJECTS, [entry('p', 0, 1, 'dir')]], [`${PROJECTS}/p`, [entry('cur.jsonl', cur.length, 900), entry('old.jsonl', old.length, 100)]]])

  const text = await recentUserMessages(fake(dirs, new Map([[`${PROJECTS}/p/cur.jsonl`, cur], [`${PROJECTS}/p/old.jsonl`, old]])).$, 1)

  expect(text).toContain('an older session')
  expect(text).not.toContain('this very session')
})

test('T13 once the answer is full, older sessions are not read at all', async () => {
  const big = user('x'.repeat(70_000))
  const small = user('older and never read')
  const dirs = new Map([[PROJECTS, [entry('p', 0, 1, 'dir')]], [`${PROJECTS}/p`, [entry('new.jsonl', big.length, 500), entry('old.jsonl', small.length, 100)]]])
  const f = fake(dirs, new Map([[`${PROJECTS}/p/new.jsonl`, big], [`${PROJECTS}/p/old.jsonl`, small]]))

  await recentUserMessages(f.$, 5)

  expect(f.reads).toEqual([`${PROJECTS}/p/new.jsonl`])
})

test('T13b only the tail of a long session file is read, a cut first line is skipped', async () => {
  const rows = [user('alpha'), user('bravo'), user('charlie')]
  const body = rows.join('\n')
  const dirs = new Map([[PROJECTS, [entry('p', 0, 1, 'dir')]], [`${PROJECTS}/p`, [entry('s.jsonl', body.length, 5)]]])

  const text = await recentUserMessages(fake(dirs, new Map([[`${PROJECTS}/p/s.jsonl`, body]])).$, 1, 4 * 1024 * 1024, rows[2]!.length + 3)

  expect(text).toContain('charlie')
  expect(text).not.toContain('alpha')
  expect(text).not.toContain('bravo')
})

test('T14 check_card on a header-only card does not claim all is well', async () => {
  const text = await checkUserCard(fake(new Map(), new Map([[USER_CARD, 'RULES\n']])).$)

  expect(text).toContain('structure')
  expect(text).toContain('no numbered rules')
})
