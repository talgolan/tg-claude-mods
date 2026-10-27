import { atom, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

// ponytail: fixed guess (about 10k tokens); tune from coverage.jsonl card lines.
const CARD_CHARS = 40_000

const chars = atom({ plugin: 'rules', key: 'chars' } as const, {})
const seen = atom({ plugin: 'rules', key: 'seen' } as const, {})

// Module variable on purpose: session.start re-reads card.md on every reload.
let card: string | undefined

export function stripTags(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.replace(/ \[[^\]]*\]\s*$/, ''))
    .join('\n')
    .trimEnd()
}

const BROWSER_TOOLS = new Set(['gsd-browser', 'playwright', 'puppeteer', 'chrome-devtools'])
const BROWSER_DENY = 'rules 18: no browser automation on this machine. Verify with tests, logs or HTTP requests instead.'
const FABLE_DENY = 'rules 19: never the fable alias. Use model opus or sonnet.'

// Command words only: `rg playwright src/` and `bun add puppeteer` must pass.
// Accepted leaks (spec): `env X=1 playwright`, scripts that call a browser tool.
export function isBrowserCommand(command: string): boolean {
  return command.split(/&&|\|\||;|\|/).some(part => {
    const words = part.trim().split(/\s+/)
    let i = 0
    if (words[i] === 'bunx' || words[i] === 'npx') {
      i++
      while (words[i]?.startsWith('-')) i++
    }
    return BROWSER_TOOLS.has(words[i] ?? '')
  })
}

// Shared .catch for the guards: a guard that throws before next() refuses.
export function guardFailed<E, R>($: EngineInterface, e: E, next: ((e: E) => R) & { called: boolean }): R | { deny: string } {
  return next.called ? next(e) : { deny: 'rules: guard failed' }
}

function loopOf(e: { agentId?: string }): string {
  return e.agentId ?? 'main'
}

async function loadCard($: EngineInterface): Promise<void> {
  try {
    card = stripTags(await $.fs.read(`${$.plugin.root}/card.md`)) || undefined
  } catch {
    card = undefined
  }
  if (card === undefined) {
    $.ui.toast(`rules: could not read ${$.plugin.root}/card.md, no rules injected`)
    $.ui.status('rules: card.md missing, no rules injected')
  } else {
    $.ui.status(undefined)
  }
}

async function markCard($: EngineInterface, loop: string, path: 'prompt' | 'spawn' | 'tool', distance: number): Promise<void> {}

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
}
