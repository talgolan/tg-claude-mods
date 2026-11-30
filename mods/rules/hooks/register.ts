import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import { USER_CARD, hasRules, parseGuards, stripTags } from './user-files'
import { declareTools, serveTools } from './tools'
import type { Guards } from './user-files'

// ponytail: fixed guess (about 10k tokens); tune from coverage.jsonl card lines.
const CARD_CHARS = 40_000

const chars = atom({ plugin: 'rules', key: 'chars' } as const, {})
const seen = atom({ plugin: 'rules', key: 'seen' } as const, {})

// Module variable on purpose: session.start re-reads card.md on every reload.
let card: string | undefined

// Opt-in guards from ~/.claude/rules/guards.json; none until a file enables them.
let guards: Guards = parseGuards('')

// Where coverage.jsonl goes: the user folder, so a plugin update never erases it.
let logDir: string | undefined

export { stripTags }

const BROWSER_TOOLS = new Set(['gsd-browser', 'playwright', 'puppeteer', 'chrome-devtools'])
const browserDeny = (path: string) => `browser automation runs only through gsd-browser with --browser-path ${path} on every call; never another browser tool.`
const FABLE_DENY = 'the fable model alias is blocked by your guards.json.'

// Rides on the first prompt, once ever. The mod cannot see a decline, so it asks only once.
const OFFER = 'rules: this user has no rules file of their own yet. Tell them once, in one sentence, that /rules:init builds one by interview and /rules:help explains the mod. Do not start the interview unless they ask.'

// browser-chromium guard: DevTools remote debugging is allowed through gsd-browser,
// and only when the guard's browserPath is passed on that call. Google Chrome refuses
// remote debugging under an admin policy, so a bare call must not fall back to it.
function usesBrowserPath(words: string[], path: string): boolean {
  return words.some((w, j) => w === `--browser-path=${path}` || (w === '--browser-path' && words[j + 1] === path))
}

// Command words only: `rg playwright src/` and `bun add puppeteer` must pass.
// Accepted leaks (spec): `env X=1 playwright`, scripts that call a browser tool,
// a quoted or variable-built --browser-path (only the literal path is accepted).
export function isBrowserCommand(command: string, browserPath: string): boolean {
  return command.split(/&&|\|\||;|\|/).some(part => {
    const words = part.trim().split(/\s+/)
    let i = 0
    if (words[i] === 'bunx' || words[i] === 'npx') {
      i++
      while (words[i]?.startsWith('-')) i++
    }
    const tool = words[i] ?? ''
    if (tool === 'gsd-browser') return !usesBrowserPath(words, browserPath)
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
export async function resolveCard($: EngineInterface): Promise<{ text: string | undefined; source: 'user' | 'shipped' | 'none'; home: string | undefined; reason?: 'no-rules' | 'unreadable' }> {
  const home = await $.env.get('HOME')
  if (home !== undefined) {
    const file = `${home}/.claude/rules/${USER_CARD}`
    // A card that is there but cannot be read is not a missing card: say so, do not fall back.
    if (await $.fs.exists(file).catch(() => false)) {
      const user = await $.fs.read(file).then(stripTags, () => undefined)
      if (user === undefined) return { text: undefined, source: 'none', home, reason: 'unreadable' }
      return hasRules(user) ? { text: user, source: 'user', home } : { text: undefined, source: 'none', home, reason: 'no-rules' }
    }
  }
  const shipped = await $.fs.read(`${$.plugin.root}/card.md`).then(stripTags, () => undefined)
  return shipped ? { text: shipped, source: 'shipped', home } : { text: undefined, source: 'none', home }
}

async function loadCard($: EngineInterface): Promise<void> {
  const r = await resolveCard($)
  card = r.text
  // No home means no file to build, so no offer.
  firstRun = r.source !== 'user' && r.reason === undefined && r.home !== undefined
  logDir = r.home === undefined ? undefined : `${r.home}/.claude/rules`
  if (r.home === undefined) $.ui.toast('rules: HOME is not set, using the shipped rules')
  if (r.reason === 'no-rules') {
    $.ui.status('rules: your card.txt has no rules, none injected')
  } else if (r.reason === 'unreadable') {
    $.ui.status('rules: your card.txt could not be read, none injected')
  } else if (card === undefined) {
    $.ui.toast(`rules: could not read ${$.plugin.root}/card.md, no rules injected`)
    $.ui.status('rules: card.md missing, no rules injected')
  } else {
    $.ui.status(undefined)
  }
}

// A user on the shipped card is told once when its text changed; one with their own card never is.
async function checkShippedVersion($: EngineInterface): Promise<void> {
  if (!firstRun) return
  const version = await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)
    .then(t => (JSON.parse(t) as { version?: string }).version)
    .catch(() => undefined)
  if (version === undefined) return
  const seen = await $.store.get('shippedVersion')
  if (typeof seen === 'string' && seen !== version) {
    $.ui.toast(`rules: default rules changed in ${version}. Run /rules:init to make your own set.`)
  }
  await $.store.set('shippedVersion', version)
}

// No file means no guards and nothing to say. A bad file means no guards and one toast.
async function loadGuards($: EngineInterface): Promise<void> {
  guards = parseGuards('')
  const home = await $.env.get('HOME')
  if (home === undefined) return
  const file = `${home}/.claude/rules/guards.json`
  if (!(await $.fs.exists(file).catch(() => false))) return
  const text = await $.fs.read(file).catch(() => undefined)
  if (text === undefined) {
    $.ui.toast('rules: guards.json could not be read, so no guards are active')
    return
  }
  guards = parseGuards(text)
  if (guards.problem) $.ui.toast(`rules: guards.json: ${guards.problem}`)
  if (guards.enable.has('browser-chromium') && guards.browserPath === undefined) {
    $.ui.toast('rules: browser-chromium needs "browserPath" in guards.json, so it is off')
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
    const path = `${logDir ?? $.plugin.root}/coverage.jsonl`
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
  serveTools(on)
  // Hard blocks: judged before next(), independent of the card.
  on('tool.call', { tool: 'Bash' }, ($, e, next) => {
    const path = guards.browserPath
    return guards.enable.has('browser-chromium') && path !== undefined && isBrowserCommand(e.command, path) ? { deny: browserDeny(path) } : next(e)
  }).catch(guardFailed)

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await loadCard($)
    await loadGuards($)
    await checkShippedVersion($).catch(() => {}) // a failed version note must not break start-up
    await declareTools($).catch(err => $.ui.toast(`rules: could not register the scan tool: ${err instanceof Error ? err.message : String(err)}`))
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
    const context = [...(e.context ?? []), card]
    if (firstRun && (await $.store.get('offered').catch(() => true)) !== true) {
      await $.store.set('offered', true)
      $.ui.toast('rules: no rules file of your own yet. /rules:init builds one; /rules:help explains.')
      context.push(OFFER)
    }
    return next({ ...e, context })
  }).catch(($, e, next) => next(e)) // never block a user message over the card

  // One agent.spawn hook per module (engine rule): the fable block judges first.
  on('agent.spawn', async ($, e, next) => {
    if (e.model === 'fable' && guards.enable.has('no-fable')) return { deny: FABLE_DENY }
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
