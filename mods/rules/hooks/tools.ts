import type { EngineInterface, On } from 'claude-code'
import { USER_CARD, checkCard, extractUserMessages, pathsIn } from './user-files'

const TOOL = 'mcp__rules__recent_user_messages'
const CHECK = 'mcp__rules__check_card'
const CHUNK = 4 * 1024 * 1024 // $.fs.read rejects a range over 4 MiB
const MAX_CHARS = 60_000
const TAIL = 8 * 1024 * 1024 // the newest part of a long session is what the scan wants

// Awaited from the one session.start hook in register.ts so the model sees the tool on its first prompt.
export async function declareTools($: EngineInterface): Promise<void> {
  await $.tool.register({
    name: 'check_card',
    description: "Mechanical checks of the user's own rules card: skipped or repeated rule numbers, duplicate rules, paths that do not exist, an unclosed tag, a missing header, and size against the budget. Read-only; answers one line per finding.",
    inputSchema: { type: 'object', properties: {} },
    isDeferred: false,
  })
  await $.tool.register({
    name: 'recent_user_messages',
    description: "The user's own typed messages from their newest Claude Code sessions, across every project, newest session first. Only call it after the user has said yes to scanning their past sessions.",
    inputSchema: {
      type: 'object',
      properties: { count: { type: 'integer', minimum: 1, maximum: 50, description: 'How many of the newest sessions to read (default 5).' } },
    },
    isDeferred: false,
  })
}

export async function recentUserMessages($: EngineInterface, count: number, chunk = CHUNK, tail = TAIL): Promise<string> {
  const home = await $.env.get('HOME')
  if (home === undefined) return 'no sessions found (HOME is not set)'
  const root = `${home}/.claude/projects`
  const current = await $.session.id() // the session running the scan would read itself
  const sessions: { project: string; id: string; mtimeMs: number; size: number; path: string }[] = []
  for (const dir of await $.fs.list(root).catch(() => [])) {
    if (dir.kind !== 'dir') continue
    for (const f of await $.fs.list(`${root}/${dir.name}`).catch(() => [])) {
      if (f.kind === 'file' && f.name.endsWith('.jsonl') && f.name !== `${current}.jsonl`) {
        sessions.push({ project: dir.name, id: f.name.slice(0, -'.jsonl'.length), mtimeMs: f.mtimeMs, size: f.size, path: `${root}/${dir.name}/${f.name}` })
      }
    }
  }
  sessions.sort((a, b) => b.mtimeMs - a.mtimeMs)
  let out = ''
  for (const s of sessions.slice(0, count)) {
    if (out.length >= MAX_CHARS) break // the answer is full: older sessions are not even read
    // Only the tail is read. A cut first line, or a multibyte character cut at a chunk edge
    // (it becomes U+FFFD inside a string), costs at most one message: a broken line fails to parse.
    let text = ''
    for (let offset = Math.max(0, s.size - tail); offset < s.size; offset += chunk) {
      text += await $.fs.read(s.path, { offset, length: chunk }).catch(() => '')
    }
    out += `## ${s.project} / ${s.id} / ${new Date(s.mtimeMs).toISOString()}\n${extractUserMessages(text).join('\n\n')}\n\n`
  }
  if (out === '') return 'no sessions found'
  return out.length > MAX_CHARS ? out.slice(0, MAX_CHARS) + '[truncated]' : out
}

// A registered tool answers with a string result; an object is refused ("does not match its output shape").
export const answer = (text: string) => ({ result: text, text })

// The person is asked before the scan tool runs, so reading every project's messages never rests on the model alone.
export const scanGate = () => ({
  decision: 'ask' as const,
  reason: "Read your typed messages from your recent sessions in every project and send them to the model.",
})

export function serveTools(on: On): void {
  on('tool.check', { tool: TOOL }, () => scanGate()).catch(() => ({ decision: 'deny' as const, reason: 'rules: the scan gate failed' }))
  on('tool.run', { tool: TOOL }, async ($, e) => {
    const asked = Math.trunc(Number((e as unknown as { count?: unknown }).count))
    const count = Number.isFinite(asked) && asked >= 1 ? Math.min(asked, 50) : 5
    return answer(await recentUserMessages($, count))
  }).catch(() => ({ deny: 'rules: the scan tool failed' }))
  on('tool.run', { tool: CHECK }, async $ => answer(await checkUserCard($))).catch(() => ({ deny: 'rules: the card check failed' }))
}

export async function checkUserCard($: EngineInterface): Promise<string> {
  const home = await $.env.get('HOME')
  const file = `${home}/.claude/rules/${USER_CARD}`
  if (home === undefined || !(await $.fs.exists(file))) return 'no user card; nothing to check'
  const text = await $.fs.read(file).catch(() => undefined)
  if (text === undefined) return 'your card.txt exists but could not be read'
  const found = new Set<string>()
  for (const p of pathsIn(text)) if (await $.fs.exists(p.startsWith('~/') ? `${home}${p.slice(1)}` : p)) found.add(p)
  const lines = checkCard(text, p => found.has(p)).map(f => `${f.rule === undefined ? '' : `rule ${f.rule}: `}${f.kind}: ${f.message}`)
  return lines.length ? lines.join('\n') : 'no mechanical problems'
}
