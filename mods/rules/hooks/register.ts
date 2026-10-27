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

  on('agent.spawn', async ($, e, next) => {
    if (card === undefined || e.resume) return next(e)
    const r = await next({ ...e, prompt: card + '\n\n' + e.prompt })
    const id = r.agentId
    if (id !== undefined) {
      await update($, chars, m => ({ ...m, [id]: 0 }))
      await markCard($, id, 'spawn', 0)
    }
    return r
  }).catch(($, e, next) => next(e))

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
