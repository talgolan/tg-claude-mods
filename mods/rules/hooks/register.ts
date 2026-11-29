import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import { hasRules, stripTags } from './user-files'

// ponytail: fixed guess (about 10k tokens); tune from coverage.jsonl card lines.
const CARD_CHARS = 40_000

const chars = atom({ plugin: 'rules', key: 'chars' } as const, {})
const seen = atom({ plugin: 'rules', key: 'seen' } as const, {})

// Module variable on purpose: session.start re-reads card.md on every reload.
let card: string | undefined

export { stripTags }

const BROWSER_TOOLS = new Set(['gsd-browser', 'playwright', 'puppeteer', 'chrome-devtools'])
const BROWSER_DENY = 'rules 12: browser automation runs only through gsd-browser with --browser-path /Applications/Chromium.app/Contents/MacOS/Chromium on every call; never Google Chrome, playwright, puppeteer or chrome-devtools.'
const FABLE_DENY = 'rules 14: never the fable alias. Use model opus or sonnet.'

// Rule 12 exception: DevTools remote debugging is allowed through gsd-browser,
// and only when this exact path is passed on that call. Google Chrome refuses
// remote debugging under an admin policy, so a bare call must not fall back to it.
const CHROMIUM = '/Applications/Chromium.app/Contents/MacOS/Chromium'

function usesChromium(words: string[]): boolean {
  return words.some((w, j) => w === `--browser-path=${CHROMIUM}` || (w === '--browser-path' && words[j + 1] === CHROMIUM))
}

// Command words only: `rg playwright src/` and `bun add puppeteer` must pass.
// Accepted leaks (spec): `env X=1 playwright`, scripts that call a browser tool,
// a quoted or variable-built --browser-path (only the literal path is accepted).
export function isBrowserCommand(command: string): boolean {
  return command.split(/&&|\|\||;|\|/).some(part => {
    const words = part.trim().split(/\s+/)
    let i = 0
    if (words[i] === 'bunx' || words[i] === 'npx') {
      i++
      while (words[i]?.startsWith('-')) i++
    }
    const tool = words[i] ?? ''
    if (tool === 'gsd-browser') return !usesChromium(words)
    return BROWSER_TOOLS.has(tool)
  })
}

// Shared .catch for the guards: a guard that throws before next() refuses.
export function guardFailed<E, R>($: EngineInterface, e: E, next: ((e: E) => R) & { called: boolean }): R | { deny: string } {
  return next.called ? next(e) : { deny: 'rules: guard failed' }
}

function loopOf(e: { agentId?: string }): string {
  return e.agentId ?? 'main'
}

// True while the user has no card of their own; the first-run offer reads it.
export let firstRun = false

// The user's card wins; the shipped card is the fallback. A user card with no rules
// injects nothing (`reason: 'no-rules'`), it never falls back silently.
export async function resolveCard($: EngineInterface): Promise<{ text: string | undefined; source: 'user' | 'shipped' | 'none'; home: string | undefined; reason?: 'no-rules' }> {
  const home = await $.env.get('HOME')
  if (home !== undefined) {
    const user = await $.fs.read(`${home}/.claude/rules/card.md`).then(stripTags, () => undefined)
    if (user !== undefined) {
      return hasRules(user) ? { text: user, source: 'user', home } : { text: undefined, source: 'none', home, reason: 'no-rules' }
    }
  }
  const shipped = await $.fs.read(`${$.plugin.root}/card.md`).then(stripTags, () => undefined)
  return shipped ? { text: shipped, source: 'shipped', home } : { text: undefined, source: 'none', home }
}

async function loadCard($: EngineInterface): Promise<void> {
  const r = await resolveCard($)
  card = r.text
  firstRun = r.source !== 'user'
  if (r.home === undefined) $.ui.toast('rules: HOME is not set, using the shipped rules')
  if (r.reason === 'no-rules') {
    $.ui.status('rules: your card.md has no rules, none injected')
  } else if (card === undefined) {
    $.ui.toast(`rules: could not read ${$.plugin.root}/card.md, no rules injected`)
    $.ui.status('rules: card.md missing, no rules injected')
  } else {
    $.ui.status(undefined)
  }
}

const LOG_LINES = 2_000

// Appends one line and keeps the newest `max`: $.fs.read rejects files over 4 MiB.
export function capLines(text: string, line: string, max: number): string {
  const lines = text.split('\n').filter(Boolean)
  lines.push(line)
  return lines.slice(-max).join('\n') + '\n'
}

// ponytail: one process only, a file lock if a second writer ever appears.
let queue: Promise<void> = Promise.resolve()

function appendLog($: EngineInterface, entry: Record<string, unknown>): Promise<void> {
  queue = queue.then(async () => {
    const path = `${$.plugin.root}/coverage.jsonl`
    const t = new Date(await $.clock.now()).toISOString()
    const old = await $.fs.read(path).catch(() => '') // missing file = empty log
    await $.fs.write(path, capLines(old, JSON.stringify({ t, ...entry }), LOG_LINES))
  }).catch(() => {}) // a failed write must not wedge every later one
  return queue
}

async function markCard($: EngineInterface, loop: string, path: 'prompt' | 'spawn' | 'tool', distance: number): Promise<void> {
  await update($, seen, m => ({ ...m, [loop]: { callsBeforeCard: m[loop]?.callsBeforeCard ?? 0, card: true } }))
  await appendLog($, { event: 'card', loop, path, chars: distance })
}

export const register: Register = on => {
  // Hard blocks: judged before next(), independent of the card.
  on('tool.call', { tool: 'Bash' }, ($, e, next) =>
    isBrowserCommand(e.command) ? { deny: BROWSER_DENY } : next(e),
  ).catch(guardFailed)

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await loadCard($)
    return r
  })

  on('prompt.submit', async ($, e, next) => {
    if (card === undefined) return next(e)
    let distance = 0
    await update($, chars, m => {
      distance = m.main ?? 0
      return { ...m, main: 0 }
    })
    await markCard($, 'main', 'prompt', distance)
    return next({ ...e, context: [...(e.context ?? []), card] })
  }).catch(($, e, next) => next(e)) // never block a user message over the card

  // One agent.spawn hook per module (engine rule): the fable block judges first.
  on('agent.spawn', async ($, e, next) => {
    if (e.model === 'fable') return { deny: FABLE_DENY }
    if (card === undefined || e.resume) return next(e)
    const r = await next({ ...e, prompt: card + '\n\n' + e.prompt })
    const id = r.agentId
    if (id !== undefined) {
      await update($, chars, m => ({ ...m, [id]: 0 }))
      await markCard($, id, 'spawn', 0)
    }
    return r
  }).catch(guardFailed) // fable block must fail closed

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (card === undefined || ran.deny !== undefined) return ran
    const loop = loopOf(e)
    const size = ran.text?.length ?? 0
    // This call ran before the card reached the loop (forks: path 2 only).
    await update($, seen, m =>
      m[loop]?.card ? m : { ...m, [loop]: { card: false, callsBeforeCard: (m[loop]?.callsBeforeCard ?? 0) + 1 } },
    )
    let distance: number | undefined
    await update($, chars, m => {
      const count = m[loop]
      // An unset count is a loop the card has not reached yet (subagent path 2).
      if (count === undefined || count + size >= CARD_CHARS) {
        distance = (count ?? 0) + size
        return { ...m, [loop]: 0 }
      }
      distance = undefined
      return { ...m, [loop]: count + size }
    })
    if (distance === undefined) return ran
    await markCard($, loop, 'tool', distance)
    return { ...ran, context: [...(ran.context ?? []), card] }
  }).catch(($, e, next) => next(e)) // a failed count must not withhold the tool's result

  // Coverage log. The card flag never resets: a loop keeps the card in its history.
  on('turn.start', async ($, e, next) => {
    const loop = loopOf(e)
    await update($, seen, m => ({ ...m, [loop]: { card: m[loop]?.card ?? false, callsBeforeCard: 0 } }))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    const loop = loopOf(e)
    const s = (await read($, seen))[loop] ?? { card: false, callsBeforeCard: 0 }
    const uncovered = !s.card
    await appendLog($, { event: 'turn', loop, turnId: e.turnId, card: s.card, callsBeforeCard: s.callsBeforeCard, uncovered })
    if (uncovered) $.ui.toast(`rules: loop ${loop} ended without the card`)
    else if (s.callsBeforeCard > 0) $.ui.toast(`rules: loop ${loop} ran ${s.callsBeforeCard} tool call(s) before the card`)
    return r
  })
}
