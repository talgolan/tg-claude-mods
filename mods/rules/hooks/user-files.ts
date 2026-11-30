// Pure helpers for the user's card. No `$` in here, so tests need no engine.

export function stripTags(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.replace(/ \[[^[\]]*\]\s*$/, ''))
    .join('\n')
    .trimEnd()
}

// A card with only a header has no rules to inject.
export function hasRules(text: string): boolean {
  return /^\d+\. /m.test(text)
}

export type GuardName = 'no-fable' | 'browser-chromium'
const GUARD_NAMES: readonly string[] = ['no-fable', 'browser-chromium']
export type Guards = { enable: ReadonlySet<GuardName>; browserPath?: string; problem?: string }

// `guards.json` is `{ "enable": [...], "browserPath": "..." }`. Anything unreadable gives
// no guards plus a `problem`; an unknown name is dropped and named, the rest still apply.
export function parseGuards(text: string): Guards {
  const none = (problem?: string): Guards => ({ enable: new Set(), problem })
  if (text.trim() === '') return none()
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (e) {
    return none(`not valid JSON (${e instanceof Error ? e.message : String(e)})`)
  }
  const obj = data as { enable?: unknown; browserPath?: unknown }
  if (typeof data !== 'object' || data === null || !Array.isArray(obj.enable) || !obj.enable.every(n => typeof n === 'string')) {
    return none('"enable" must be a list of guard names')
  }
  const names = obj.enable as string[]
  const unknown = names.filter(n => !GUARD_NAMES.includes(n))
  return {
    enable: new Set(names.filter(n => GUARD_NAMES.includes(n)) as GuardName[]),
    browserPath: typeof obj.browserPath === 'string' ? obj.browserPath : undefined,
    problem: unknown.length ? `unknown guard: ${unknown.join(', ')}` : undefined,
  }
}

// The user's own typed messages from one session's .jsonl, oldest first, repeats dropped.
// Tool results (array rows of tool_result blocks) and hook-injected context (separate
// `attachment` rows) are other row shapes, so filtering by shape leaves only what was typed.
// Rows that look typed but are not: slash-command wrappers and background-task notes.
const NOT_TYPED = /^<(command-|local-command-|task-notification|system-reminder)/

export function extractUserMessages(jsonl: string): string[] {
  const seen = new Set<string>()
  for (const line of jsonl.split('\n')) {
    let row: { type?: string; isMeta?: boolean; message?: { content?: unknown } } | null
    try {
      row = JSON.parse(line)
    } catch {
      continue // a blank line or one cut at a chunk edge
    }
    if (row?.type !== 'user' || row.isMeta) continue // isMeta rows are skill bodies and command captions
    const c = row.message?.content
    const blocks = Array.isArray(c) ? (c as { type?: string; text?: string }[]) : undefined
    const text = typeof c === 'string' ? c : blocks?.length && blocks.every(b => b?.type === 'text') ? blocks.map(b => b.text).join('\n') : ''
    if (text.trim() && !NOT_TYPED.test(text.trimStart())) seen.add(text)
  }
  return [...seen]
}

// Claude Code loads every .md under ~/.claude/rules by itself, so the user card must not end in .md.
export const USER_CARD = 'card.txt'

export type Finding = { rule?: number; kind: 'numbering' | 'duplicate' | 'size' | 'structure' | 'missing-path' | 'reference'; message: string }

const BUDGET = 4000 // about 1,000 tokens: the card rides on every prompt
// An absolute path with two segments, or a home path. `/rules:init` and `/code-review` are commands, not paths.
const PATH = /^(?:~\/[\w.~/-]+|\/[\w.~-]+\/[\w.~/-]+)$/

export function pathsIn(text: string): string[] {
  const words = text.split(/\s+/).map(w => w.replace(/^[("'`]+|[.,;:)"'`]+$/g, ''))
  return [...new Set(words.filter(w => PATH.test(w)))]
}

// The checks code can decide; clarity, relevance and conflicts stay with the model.
// `exists` is told which paths in the card are real, already resolved by the caller.
export function checkCard(text: string, exists: (path: string) => boolean): Finding[] {
  const findings: Finding[] = []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  if (/^\d+\. /.test(lines[0] ?? '')) findings.push({ kind: 'structure', message: 'the card has no header line' })

  const rules: { n: number; body: string }[] = []
  for (const line of lines) {
    const m = /^(\d+)\. (.*)$/.exec(line)
    if (!m) continue
    const n = Number(m[1])
    const body = m[2] ?? ''
    rules.push({ n, body })
    if (/ \[[^\s\]][^\]]*$/.test(body)) findings.push({ rule: n, kind: 'structure', message: 'a tag is opened with [ and never closed' })
  }

  if (rules.length === 0) {
    findings.push({ kind: 'structure', message: 'the card has no numbered rules; a rule is a line like "1. text"' })
  }

  const seen = new Set<number>()
  for (const { n } of rules) {
    if (seen.has(n)) findings.push({ kind: 'numbering', message: `rule number ${n} appears more than once` })
    seen.add(n)
  }
  const gaps = Array.from({ length: Math.max(0, ...seen) }, (_, i) => i + 1).filter(n => !seen.has(n))
  if (gaps.length) findings.push({ kind: 'numbering', message: `rule numbers skip ${gaps.join(', ')}` })

  for (const { n, body } of rules) {
    for (const m of body.matchAll(/\brules? (\d+)\b/gi)) {
      const ref = Number(m[1])
      if (!seen.has(ref)) findings.push({ rule: n, kind: 'reference', message: `mentions rule ${ref}, which does not exist` })
    }
  }

  const first = new Map<string, number>()
  for (const { n, body } of rules) {
    const key = stripTags(body).toLowerCase().replace(/\s+/g, ' ').trim()
    const was = first.get(key)
    if (was === undefined) first.set(key, n)
    else findings.push({ rule: n, kind: 'duplicate', message: `same as rule ${was}` })
  }

  for (const { n, body } of rules) {
    for (const p of pathsIn(body)) if (!exists(p)) findings.push({ rule: n, kind: 'missing-path', message: `${p} does not exist` })
  }

  const size = stripTags(text).length
  if (size > BUDGET) {
    const longest = [...rules].sort((a, b) => b.body.length - a.body.length).slice(0, 3).map(r => `rule ${r.n} (${r.body.length})`).join(', ')
    findings.push({ kind: 'size', message: `the card is ${size} characters, budget about ${BUDGET}; longest: ${longest}` })
  }
  return findings
}
