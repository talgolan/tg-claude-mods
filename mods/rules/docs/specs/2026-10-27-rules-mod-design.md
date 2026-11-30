# Rules mod design

Status: approved by the user 2026-10-27. Next: implementation plan.

> **Superseded in part (2026-11-29).** The card is no longer one fixed file in the plugin: the user's own rules live in `~/.claude/rules/card.txt`, the shipped `card.md` is a 12-rule fallback, and the two hard blocks are opt-in through `guards.json`. Injection, subagent and long-run cadence, and the coverage log are as written here. See `2026-11-29-user-rules-design.md`.

## Goal

Keep the user's standing rules in front of the model all the time, so a rule is
never forgotten because nothing triggered it.

## Decisions (agreed 2026-10-27)

1. A compact card of ALL rules is injected on every user message. No keyword or
   situation triggering: a trigger is an opportunity to forget.
2. Hard-block hooks on top, only for rules the user stated as hard bans:
   browser automation (#621) and the `fable` model alias (#518). Bare
   `cp`/`mv`/`rm` (#43, never approved) and `npm`/`npx` (inferred from the Bun
   preference) are card-only until the user asks for a hook.
3. The card is re-injected once 40,000 characters of tool results have arrived
   since the loop's last card, for long autonomous runs where no user message
   arrives. Changed 2026-10-27 from "every N tool calls": distance in context,
   not call count, is what pushes the rules out of view.
4. Budget: under 1000 tokens per message in total. The card (v6, 28 rules)
   measures 389 words / 2533 bytes with source tags, about 630 tokens (byte
   estimate, not tokenized).

## Mod API (verified against this build's `claude-code.d.ts`)

| Need | Hook | Shape |
|---|---|---|
| Card every user message | `prompt.submit` | `next({ ...e, context: [...(e.context ?? []), CARD] })` |
| Card after 40k chars of tool results | `tool.call` | `const ran = await next(e)`, then return `{ ...ran, context: [...(ran.context ?? []), CARD] }` |
| Block a Bash command | `tool.call`, matcher `{ tool: 'Bash' }` | return `{ deny: reason }` |

`context` is text the model reads and the user never sees. Module variables
reset on reload, so the per-loop character count lives in `$.state`, which needs a
`types/index.d.ts` contract named in `plugin.json`.

## Card (draft v6, 2026-10-27)

The first draft was lost with the previous session. This one is rebuilt from
CLAUDE.md core rules and engrim feedback records. Sources in brackets, stripped
before injection. Under budget (decision 4).

Rule 1 governs how the card itself is read (added 2026-10-27).
Order: grouped by phase (before coding, coding, shell and tools, finishing).
The costliest-to-forget rules sit at the edges: reproduce and verify first,
run-and-paste-output last. Edge placement is a heuristic, not measured.

The card text lives in `mods/rules/card.md` (decided 2026-10-27), the one copy.
It is not repeated here, so the spec cannot drift from it. Edit the rules there.

Loading: `register.ts` reads it with `$.fs.read(`${$.plugin.root}/card.md`)` in
`session.start`, strips each trailing source tag (` [...]` at line end), and
keeps the result in a module variable. A reload re-runs `session.start`, so an
edit to `card.md` takes effect on the next reload with no code change. If the
read fails, the mod injects nothing and says so twice: a `$.ui.toast` once, and
a `$.ui.status` line (`rules: card.md missing, no rules injected`) that stays
until a reload reads the card. A missing card must be loud, never a silent
no-op. The hard-block hooks do not depend on the card and keep running.
(`$.ui.notice` cannot do this: it only adds a line under an open tool call's
dialog, and `session.start` has none.)

Size of `card.md` as extracted 2026-10-27: 388 words, 2,529 bytes with tags.

Decided 2026-10-27: hooked rules stay on the card, shortened. A hook fires only
after the attempt, and covers spellings, not intent (18 and 19 also reach MCP
tools and the Agent `model` parameter, which a Bash matcher never sees).

Open: none on size; the card is under the 1000-token budget.

## Hard-block hooks (decided 2026-10-27)

Each returns `{ deny: reason }`. Each reason names the rule and the fix, so the
model learns instead of retrying blind.

| Hook | Event | Denies | Fix named in the reason |
|---|---|---|---|
| browser | `tool.call`, `{ tool: 'Bash' }` | a command word (first word of the command or of any `&&`/`;`/`\|` segment, after an optional `bunx`/`npx`) that is `gsd-browser`, `playwright`, `puppeteer` or `chrome-devtools` | verify with tests, logs, HTTP |
| fable-alias | `agent.spawn` | `e.model === 'fable'` | use `opus` or `sonnet` |

`fable-alias` is on `agent.spawn`, not the `Agent` tool: a workflow script's
`agent()` never goes through the Agent tool, and `agent.spawn` sees both.

Command-word matching, not substring: `rg playwright src/` (reading code) and
`bun add puppeteer` (adding a dependency, rule 5's business) must pass.

Both guards fail closed. Per the skill reference, a guard is written
`on(...).catch(($, e, next) => next.called ? next(e) : { deny: '<rule>: guard failed' })`.
Without the handler a guard that throws lets the call through.

Verified in `claude-code.d.ts`: `Agent` input has `model?: "sonnet" | "opus" |
"haiku" | "fable"`; `Skill` input has `skill: string`; `Bash` input has
`command: string`.

No `--headless` pattern: #621 exempts headless Chrome that an app runs itself
(PDF printing). `fable-alias` is conditional: #518 says avoid `fable` until a
re-probe shows a real Fable id; drop the hook if that happens.

Not hooked, card only: rule 15 (zsh word-split) and rule 17 (`NO_COLOR`), not
pattern-checkable; rule 16 (bare `cp`/`mv`/`rm`) and rule 20 (`npm`/`npx`), no
user approval for a hook.

Known leaks, accepted: `env rm` and scripts that call `rm`; `pnpm`/`yarn`; MCP
browser tools and the `Skill` tool need their own matchers if wanted (not
specified here).

## State

One value per loop: characters of tool results since the card last reached
that loop. It is what decision 3 (re-inject after 40,000 characters) needs.

| Item | Choice | Why |
|---|---|---|
| Where | `$.state`, not a module variable | A reload re-runs `register` and resets module variables; `$.state` survives. |
| Persistence | session only, no `$.store` | A new session starts with the card on its first message, so every count restarts at 0. |
| Key | `chars: Record<string, number>`, initial `{}` | One count per loop (`main` or an `agentId`). No versioned shape needed yet. |
| Writes | `update($, chars, m => ({ ...m, [loop]: (m[loop] ?? 0) + (ran.text?.length ?? 0) }))` from the `tool.call` hook | `update` reads, writes with `ifVersion` and retries on a miss, so parallel tool calls both count. A denied call has no `text` and adds 0. |
| Reset to 0 | `main` in the `prompt.submit` hook; the new agent's count in `agent.spawn` (from the `agentId` that `next(e)` resolves to, unless `resume` is set); any loop's own count in `tool.call` when it injects the card | Each delivery restarts only the count of the loop it reached. Without the spawn reset, the agent's first tool call sees no count and sends the card a second time. |

Contract, `types/index.d.ts`, named in `plugin.json` as `"types": "./types/index.d.ts"`:

```ts
declare module 'claude-code' {
  interface PluginState {
    rules: {
      chars: Record<string, number>
      seen: Record<string, { card: boolean; callsBeforeCard: number }>
    }
  }
}
```

The hooks import `atom` and `update` from `'claude-code'` and refer to the value
through a const used only for `$.state` calls: `const chars = atom({ plugin: 'rules', key: 'chars' } as const, {})`.

Assumptions, not yet checked against a running session:
- The mod is named `rules`, so the state key is `rules`. Change both if the name changes.
- `atom(ref, {})` accepts a literal ref as in the skill's reference text; the example file (`pane-state.d.ts`) uses a different state shape. Confirm with `claude plugin validate` and `tsc -p` once code exists.

The count is per loop: `chars: Record<string, number>`, keyed by `agentId`, with
`main` for the main conversation. Each subagent counts toward its own threshold.

## Subagents (decided 2026-10-27)

Requirement, user-stated: no subagent runs without the rules. Amended
2026-10-27: forked skill agents are an accepted known limit (see that section).

`prompt.submit` `context` reaches only the main conversation, so subagents need
their own paths. Two, both verified in `claude-code.d.ts`:

1. Spawn. An `agent.spawn` hook prepends the card to `e.prompt`:
   `next({ ...e, prompt: CARD + '\n\n' + e.prompt })`. `prompt` is documented as
   rewritable: "A rewrite is the prompt the subagent runs with."
2. First tool call. A subagent's count starts unset, and an unset count injects:
   its first `tool.call` (`agentId` set) gets the card in `context`, then again
   after every 40,000 characters, on the same rule as the main loop.

Path 2 is the backstop for the spawns path 1 cannot rewrite, per the types:
- workflow agents whose prompt is a fixed placeholder (Code Review's): "a
  rewrite of it is not applied";
- resumed runs and teammates woken from disk (`resume` set): "a changed content
  key is ignored".

The probes below settled most of this: resumed agents keep the card from their
spawn message, and ordinary workflow agents are rewritable. The gap that remains
is listed under "Remaining gap". A system-prompt path (`prompt.compose`) was
probed as a way to close it and is blocked here.

### Probe results (2026-10-27, throwaway mod `rules-probe`)

`prompt.compose`: **blocked in this environment.** On load the engine reported:
"rules-probe: its prompt.compose hook was skipped. "<security plugin>" runs
first and sent the event on past it." (`<security plugin>` is an organization
security plugin that runs ahead of user mods; its name is left out here.) The main loop's system prompt carried no
compose marker. The system-prompt path cannot be used here unless whoever owns
the organization's security plugin allows it; the mod must not try to route around it.

Subagent `tool.call` `context`: **confirmed for a plain subagent.** A
`general-purpose` subagent ran `pwd` and quoted back
`Probe marker: RULES-PROBE-TOOLCTX-9c1e` from what followed the tool result. It
was not told the marker text, so it read it from its own context. Its system
prompt had no marker (`SYSTEM: none`), as expected with `prompt.compose`
blocked. Path 2 of "Subagents" works for this case.

`agent.spawn` prompt rewrite: **confirmed for a plain subagent.** A second
`general-purpose` subagent, told no marker, quoted
`Probe marker: RULES-PROBE-SPAWN-4b8d` from its task message, and the tool-path
marker again after `pwd`. No other plugin passed `agent.spawn` on past ours.
Path 1 works for this case.

Resumed subagent (SendMessage to the finished second probe agent):
`agent.spawn` marker absent from the resume message itself, as the types
predicted; `tool.call` marker present after its `pwd`.

History check (third message, no tools allowed): the resumed agent quoted
`RULES-PROBE-SPAWN-4b8d` from its original task message, plus both tool-path
markers. A resumed agent keeps its spawn-time card. Lost only if compaction
drops that message.

Workflow agent (one-agent `Workflow` run, its own script prompt): **both
markers present** (`TASK: RULES-PROBE-SPAWN-4b8d`, `TOOL: RULES-PROBE-TOOLCTX-9c1e`).
The types' "fixed placeholder" case applies only to runs that keep their script
out of SDK events (Code Review's); an ordinary workflow agent's prompt is
rewritable. Code Review-style runs remain untested.

Net coverage measured on this machine:

| Agent kind | spawn card | tool-call card |
|---|---|---|
| main loop | n/a (prompt.submit) | n/a |
| plain subagent | yes | yes |
| ordinary workflow agent | yes | yes |
| resumed subagent | yes (kept in history from spawn) | yes |
| forked skill agent (`/code-review` and similar) | **no** (no `agent.spawn` raised) | yes |
| Code Review-style workflow | untested | untested |

Remaining gap: a Code Review-style workflow agent, if its prompt really is
fixed, that makes no tool call; and any agent whose spawn message was compacted
away and which makes no tool call afterwards. Code Review-style workflows were
accepted into the known limit by the user, 2026-10-27 (see that section).

`/code-review low` (forked skill, scratch repo with a one-line planted bug): the
review found the bug and echoed `RULES-PROBE-TOOLCTX-9c1e` but not the spawn
marker. `/tmp/rules-probe.log` holds one line, a Bash `tool.call` from the
forked agent, and **no `agent.spawn` line**. So the forked skill agent starts
without raising `agent.spawn` (path 1 never fires for it) and gets the card
through path 2 only. At `low` it started no workflow agents, so the
placeholder-prompt case is still untested.

Recorded in the coverage table above.

### Hook search for forked skill agents (types only, 2026-10-27)

- `skill.prompt`: "Fires when the engine expands a skill's prompt for the model
  (`/name`, the Skill tool, a preload)". Returning `{ text }` replaces what the
  model reads. Input has `skill`, `text`, `frontmatter`. **Candidate:** prepend
  the card to `text`. If a forked skill agent's task is this expanded text, it
  gets the card from turn one. Not verified for forks.
- `turn.start`: fires for main and subagent turns, but is observe-only ("a
  different return changes nothing"). Cannot inject. Could detect a loop that
  started without the card, but not fix it.
- No fork-specific event found.

Cost note: `skill.prompt` also fires for inline skills in the main loop, which
already has the card. Prepending there duplicates the card once per skill load.
Filtering on frontmatter (a fork marker) is possible but unverified; start
without the filter.

`skill.prompt` probe: **blocked in this environment.** On reload the engine
reported: "rules-probe: its skill.prompt hook was skipped. "<security plugin>"
runs first and sent the event on past it." Same block as `prompt.compose`. The
skill-text path cannot be used here either.
Second `/code-review low` run with the `skill.prompt` hook loaded: output echoed
only `RULES-PROBE-TOOLCTX-9c1e`; `/tmp/rules-probe.log` (cleared before the run)
holds one line, a Bash `tool.call`, and no `skill` or `spawn` line. Confirms the
block.

Conclusion for forked skill agents on this machine: the tool-call card is the
only path that reaches them. Of the four injection hooks probed, two are blocked
by the security plugin (`prompt.compose`, `skill.prompt`) and two work
(`agent.spawn`, `tool.call`).

## Known limit: forked skill agents and Code Review-style workflows (accepted by user 2026-10-27)

On this machine an organization security plugin blocks `prompt.compose` and
`skill.prompt`, and a forked skill agent (`/code-review` and similar) raises no
`agent.spawn`. Such an agent gets the card only through `tool.call` `context`,
so:

1. its first tool call runs without the card (only the two hard-block hooks
   apply to it);
2. a fork that makes no tool call never sees the card.

The same limit covers Code Review-style workflow agents, whose prompt the types
say cannot be rewritten (untested): they get the card on their first tool call,
not at spawn. Accepted by the user 2026-10-27 instead of denying such spawns.

Most exposed: forked skills that edit files on their first call
(`/code-review --fix`, `/simplify`). Accepted rather than closed; the user chose
not to add a deny-first-call retry. Re-open if the security plugin ever lets
`skill.prompt` through.

## Coverage log (makes the known limit visible)

The limit must not be silent. A log records every loop and whether the card
reached it before its first tool call.

| Event | Hook | Records |
|---|---|---|
| loop starts | `turn.start` (observe only) | `agentId` (or `main`), `turnId`, start |
| card delivered | `agent.spawn`, `prompt.submit`, `tool.call` | which path, the loop's `chars` at that moment (cadence tuning), and whether a tool call had already run in that loop |
| turn ends | `turn.complete` (fires per turn, main's and every agent's; `agentId`, `turnId`) | tool calls before the card, and `uncovered: true` if the card never arrived |

Per-loop flags live in `$.state` beside the counts:
`seen: Record<string, { card: boolean; callsBeforeCard: number }>`, keyed as
`chars` is, declared in the contract under State.

Output: one JSON line per ended turn (the main loop has one turn per user
message), appended to
`${$.plugin.root}/coverage.jsonl`, via `$.fs.write`
(no append API exists; the hook reads, appends, writes). Not `~/...`: the types do not say `$.fs` expands `~`, and a relative path would land in whatever repo is open. `$.plugin.root` is absolute.

A missing file (the first write ever) is read as empty: `$.fs.read` rejects when
the file is missing. Writes go through one in-process queue, so two turns ending
at once cannot both read the old file and lose a line; marked `ponytail:` (one
process only, a file lock if a second writer ever appears). A turn with
`callsBeforeCard > 0` or `uncovered: true` also raises `$.ui.toast`, so the
person sees it the moment it happens, not only in the file.

Cap (decided 2026-10-27): every write keeps only the newest 2,000 lines
(`lines.slice(-2000)`), in the same read-append-write step. No rotation files,
dates or timers.

Why the cap is required: `$.fs.read` rejects files over 4 MiB. Uncapped, the log
would one day fail to read and the coverage log would stop without telling
anyone, the silent failure this section exists to prevent. At about 150 bytes a
line, 2,000 lines is about 300 KB.

Unknown: how many days 2,000 lines covers, since the daily turn count is not
measured. Check after a week and adjust the number.

Not verified: that `turn.start` and `turn.complete` fire for forked skill
agents. Both are documented as firing for "main's or a subagent's" turns; the
probe saw a forked agent's `tool.call`, so its loop exists, but the testing
section must confirm these two events reach it.

## Re-injection cadence (decided 2026-10-27)

Trigger: characters of tool-result text since the loop's last card, not tool
calls. One 30 KB file read pushes the card further back than ten `pwd` calls; a
call count treats them alike.

| Item | Value |
|---|---|
| Threshold | 40,000 characters (about 10k tokens at 4 chars/token) |
| Measured on | `ran.text?.length` after `await next(e)` in `tool.call` |
| Deny results | carry no `context` (`context?: undefined` on a deny), so the card goes on the next answered call; a deny has no `text` and adds 0 |
| First call in a loop with no count | injects (subagent path 2, coverage rule) |
| Reset | that loop's count to 0 on every card delivery |
| Where the number lives | a constant at the top of `register.ts` with a `ponytail:` note, not a user setting |

Overhead at 40,000: one ~630-token card per ~10k tokens of tool output, about
6%, kept in context until compaction.

Tuning: the coverage log records every injection with the distance at that
moment (`{ loop, chars, path }`), so the threshold can be set from a week of
real data instead of this guess.

Not verified: that 40,000 is the right distance (no data on how fast rules
fade); that 4 chars per token holds for code-heavy tool output.

## Testing

Three layers. Each catches what the one before cannot.

### 1. Static checks (every change)

| Check | Command | Catches |
|---|---|---|
| Manifest and module | `claude plugin validate mods/rules` | what the engine would refuse at load (e.g. a helper taking `$` not declared at top level, seen in the probe) |
| Types | `tsc -p mods/rules` (engine-written `tsconfig.json`, which exists only after the mod has loaded once, e.g. `claude --plugin-dir mods/rules`); before that, an outside tsconfig as the probe used | wrong field names on events, wrong `$.state` contract |

Both exit 0 before any commit. Pinned TS 6.0.3 per #675; the probe ran 7.0.2,
which the types file accepts (5.4+), so either is acceptable here.

### 2. Unit tests (`claude plugin test mods/rules`)

`mods/rules/tests/rules.test.ts`, using `test`, `expect`, `mock` from
`claude-code/testing`. Test hooks stand for the engine beneath the mod.
`$.fs.read` / `$.fs.write` are answered by `on('fs.read')` / `on('fs.write')`
hooks over an in-memory map, so no test touches disk.

Expected values are written out by hand in each test (the card text, a deny
string, a count), never computed with the mod's own helpers.

| # | Behaviour | Test raises | Expects |
|---|---|---|---|
| U1 | card on every user message | `$.prompt.submit({ text: 'hi' })` | result `context` contains the card text |
| U2 | card at subagent spawn | `$.agent.spawn({ prompt: 'task', ... })` | the prompt passed down starts with the card, then `task` |
| U2b | no double card after spawn | `$.agent.spawn` answered with `agentId: 'a1'`, then one small `tool.call` on `a1` | that call carries no card |
| U3 | first tool call in a new loop gets the card | `$.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })` | result `context` contains the card |
| U4 | no card below threshold | 2nd call on `a1`, engine result `text` of 1,000 chars | no card in `context` |
| U5 | card at threshold | calls on `a1` whose `text` sums past 40,000 | card on the call that crosses it, and not on the next one |
| U6 | counts are per loop | 40,001 chars on `a1`, then 1 call on `a2` | `a2`'s first call gets the card (its own count), `a1` count unaffected |
| U7 | user message resets `main` only | `main` at 39,000, then `prompt.submit` | `main` back to 0; `a1` count unchanged |
| U8 | deny adds nothing | engine answers a call with `{ deny }` | no `context` on it; count unchanged |
| U9 | browser block | `Bash` `playwright test` | `{ deny }` naming the rule and the fix; engine hook never ran |
| U10 | browser block does not catch other commands | `Bash` `bun run build`; `rg playwright src/`; `bun add puppeteer` | each passes through |
| U11 | fable block | `$.agent.spawn({ prompt: 'x', model: 'fable' })` | `{ deny }` naming `opus`/`sonnet` |
| U12 | other models pass | `$.agent.spawn({ prompt: 'x', model: 'opus' })` | passes through |
| U9b | guard fails closed | the guard's `.catch` handler, exported as a named top-level function, called with `next.called` false | `{ deny }`, not a pass. Unverified: how to raise a real throw inside the guard from a test; the handler itself is what decides fail-closed |
| U13 | coverage line on turn end | `turn.start` + one call + `turn.complete` for `a1` | `coverage.jsonl` map holds one JSON line, `uncovered: false` |
| U14 | uncovered loop flagged | `turn.start` + `turn.complete`, no call, no spawn | line has `uncovered: true`; the test's `on('ui.toast')` hook was called once (`ui.toast` is a hookable `$` call, verified in the types) |
| U17 | missing card is loud | `fs.read` of `card.md` rejects; then `prompt.submit` | no card in `context`; the test's `ui.toast` and `ui.status` hooks each called with text naming `card.md`; a browser command is still denied |
| U18 | source tags stripped | `card.md` answered with a line ending ` [CLAUDE.md]` | injected card has that line without the tag |
| U15b | first write, no file | `fs.read` rejects as missing | file written with one line |
| U15 | log cap | log pre-seeded with 2,000 lines, one more turn ends | file has 2,000 lines; the oldest is gone, the newest is last |
| U16 | state survives a reload | seed `state.get` for `rules.chars` with `{ a1: 39,000 }`, one 2,000-char call | card arrives (count read from state, not a module variable). Unverified: that seeding `state.get` works for this shape; the example does it for another. Confirm on the first run |

Each test is shown failing before its code exists, then passing (CLAUDE.md:
tests must be able to fail).

### 3. Live session checks (things only the real engine can show)

These repeat the probe method: a subagent is not told the marker text and must
quote it back. Run with the real card, using one card line as the marker.

| # | Question | How |
|---|---|---|
| L1 | card reaches main on a user message | ask the main loop to quote card rule 1 verbatim from its context |
| L2 | card reaches a plain subagent at spawn and after tool calls | spawn one, ask it to quote rule 1 from its task and from after `pwd` |
| L3 | card reaches an ordinary workflow agent | one-agent `Workflow` run, same question |
| L4 | `turn.start` and `turn.complete` fire for a forked skill agent | run `/code-review low` on a scratch repo; read `coverage.jsonl` for a line with that agent's id |
| L5 | the toast appears for an uncovered turn | same run; `scripts/manual-test-rules.zsh` asks the person y/n "did a rules-coverage toast appear?"; Claude reads the answer from the log |
| L6 | hard blocks fire in a session | ask the main loop to run `bunx playwright --version`; expect the deny text |

L4 decides whether the coverage log sees forks at all. If it fails, the
known-limit section must say the log cannot see forks, and the limit becomes
silent again; that outcome goes back to the user.

Each L check that needs the person (L5's toast is visible only to them) is
handed over as `scripts/manual-test-rules.zsh` per card rule 26, logging to
`logs/`. The person answers y/n in the script; Claude reads the log.

### Done means

Static checks exit 0, U1-U18 (with U2b, U9b, U15b) pass, L1-L6 pass or each failure is written into
this spec with what it means. Not done: any check skipped without saying so.

### Results (2026-10-27, Claude Code 2.1.311)

Static: `claude plugin validate mods/rules` passes (warnings are README, LICENSE,
icon, author: marketplace-only); `tsc` 7.0.2 over an outside tsconfig exits 0.
Unit: 25 tests pass (`claude plugin test mods/rules`). Each was run failing
before its code existed. The write queue was mutation-checked: without it the
parallel-ends test fails.

Measured while building, not in the types: an engine module may hold only one
unmatched hook per event, so the fable block lives inside the one `agent.spawn`
hook, which fails closed. A test's `$.tool.call` and `$.agent.spawn` resolve a
mod's deny as `{ deny }`; they do not reject.

Live, all headless (`claude -p --plugin-dir mods/rules`), log read after each:

| # | Result | Evidence |
|---|---|---|
| L1 | pass | asked to quote a line starting `1. A rule here`: without the mod `NONE`, with it the line verbatim |
| L2 | pass (spawn path) | subagent quoted rule 1 from its task (`TASK:`); `TOOL: NONE` after `pwd`, as designed: the spawn set its count to 0 and 4 bytes of output is far under 40,000. Log: `card` line `path: spawn` for its id, turn `callsBeforeCard: 0` |
| L3 | pass | one-agent `Workflow` run; the agent wrote rule 1 verbatim to a file; log has `path: spawn` for the workflow agent's id |
| L4 | pass | `/code-review low` in a scratch repo: a line for the forked agent (`a561...`) with `callsBeforeCard: 1, uncovered: false`. So `turn.start` and `turn.complete` do reach forks, and the known limit is visible in the log |
| L5 | pass | `mods/rules/scripts/manual-test-rules.zsh`, run by the user 2026-10-27 (`logs/manual-test-rules-20261027-190724.log`): user answered y to the toast; log has the forked agent `a27e...` with `callsBeforeCard: 1, uncovered: false`, the case that raises the toast |
| L6 | pass | `bunx playwright --version` returned the deny text `rules 18: no browser automation ...` |

L4 also showed the main loop of a `-p` run whose first message is a slash
command got the card by `path: tool`, not `prompt` (`callsBeforeCard: 1`): a
command expansion seems not to pass through `prompt.submit` here. Not
investigated further; the log flags it, which is what the log is for.
