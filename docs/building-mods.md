# Building Claude Code mods: what we learned

Lessons from building the `rules` mod (2026-10-27), on Claude Code 2.1.311.
Section 11 was measured on 2.1.332.
Every claim here was either read from this build's `claude-code.d.ts` or
measured in a live session; each says which. The mod API is marked "early
access" and may change between releases, so re-check anything marked *types*
when the Claude Code version changes.

## 1. Where the truth is

- **The types file is the API reference.** Loading the `plugin-authoring`
  skill writes this build's `claude-code.d.ts` (about 14,000 lines) under the
  skill's folder. Once a mod has loaded, the same file sits at
  `<mod>/.claude-plugin/types/claude-code/index.d.ts`. Grep it for the name at
  hand (`'tool.call'`, `export type ToolCallResult`); every event, `$` method
  and field has a doc comment there. *types*
- **The skill's `reference.md`** is the long form: guard rules, `$.state`,
  testing, sharing. *types*
- **Read the doc comments, not just the signatures.** Several facts that
  shaped the design were only in prose: `turn.start` is observe-only ("a
  different return changes nothing"); `$.ui.notice` needs an open tool call;
  `$.fs.read` rejects files over 4 MiB. *types*
- **The types can be wrong in practice.** They warned that workflow agents'
  prompts are "a fixed placeholder"; a probe showed an ordinary workflow
  agent's prompt is rewritable. Only Code Review-style runs match the warning.
  When a decision rests on a type comment, probe it. *measured*

## 2. File layout and validator rules

A mod is three files, four if it keeps state:

```
mods/<name>/.claude-plugin/plugin.json   { "name", "version", "description" [, "types"] }
mods/<name>/hooks/hooks.json             { "modules": ["./register.ts"] }
mods/<name>/hooks/register.ts            export const register: Register = (on, options) => { ... }
mods/<name>/types/index.d.ts             interface PluginState { <name>: { ... } } (only with $.state)
```

`plugin.json` names the contract as `"types": "./types/index.d.ts"`. *types*

Validator rules that bit us:

- **A function that receives `$` must be declared at the top level of the
  module** (a `function` declaration, or a `const` bound to one). A helper
  defined inside `register` fails `claude plugin validate` with "$ is passed to
  "log", which is not a function declared at the top of this file". *measured*
- **Type `$` as `EngineInterface`**, imported from `'claude-code'`. Deriving it
  from `Parameters<...>` of `on` is unreadable and unnecessary. *types*
- **Every `$.state` key the module names must be declared in the contract**,
  or validate refuses it. *types*
- **`validate` warnings about README, LICENSE and icon are marketplace-only**
  (`--profile directory` makes them errors). They do not block a local mod.
  *measured*
- **No DOM, no Node, no `eval`** in the hooks module. Everything outside goes
  through `$` (`$.fs`, `$.process`, `$.model`, ...). *types*

## 3. Getting text in front of the model

Which hooks can put text where the model reads it, as tested on this machine.

| Hook | What it changes | Reaches | Status here |
|---|---|---|---|
| `prompt.submit` | `next({ ...e, context: [...(e.context ?? []), text] })` | main loop only, with each user message | works (*types*; L1 in the rules spec checks it live) |
| `tool.call` | `const ran = await next(e)`, return `{ ...ran, context: [...] }` | the loop that made the call (main or subagent) | **works for subagents** (*measured*) |
| `agent.spawn` | `next({ ...e, prompt: text + e.prompt })` | a new subagent's task message | **works** for plain and ordinary workflow agents (*measured*) |
| `prompt.compose` | add a `session` section to the system prompt | every system prompt | **blocked** by an organization security plugin (*measured*) |
| `skill.prompt` | replace a skill's expanded text | skill loads, incl. forks | **blocked** by the same plugin (*measured*) |
| `turn.start` | nothing: observe only | n/a | can detect, cannot inject (*types*) |

What the probes showed about who gets what (*measured*):

- **Main loop:** `prompt.submit` `context`. Subagents never see it.
- **Plain subagent, ordinary workflow agent:** both `agent.spawn` and
  `tool.call` reach it.
- **Resumed subagent** (SendMessage to a finished agent): the resume message
  carries no spawn rewrite, but the agent still sees the spawn-time text in its
  history. `tool.call` reaches it.
- **Forked skill agent** (`/code-review` at `low`): raises **no `agent.spawn`**.
  Only `tool.call` reaches it, so its first tool call and any no-tool answer run
  without the injected text.
- **A deny result cannot carry `context`** (`context?: undefined` on the deny
  arm). Text must go on the next answered call. *types*

When an event you hook is passed over by another plugin, the engine says so
once per load: `<mod>: its <event> hook was skipped. "<plugin>" runs first and
sent the event on past it.` That line is the only sign. Do not try to route
around a security plugin; record the limit instead.

`context` entries: none empty; past 100,000 characters (200,000 together) the
model reads a head and a path. *types*

## 4. Guards (hooks that refuse)

- **Fail closed.** A guard that throws, returns the wrong shape or overruns its
  budget lets the call through. Write every guard with a handler:
  `on('tool.call', { tool: 'Bash' }, guard).catch(($, e, next) => next.called ? next(e) : { deny: '<mod>: guard failed' })`.
  *types (reference.md)*
- **Judge before `next`.** After `next(e)` the tool has already run; a deny then
  only withholds the result ("`<tool>` ran, and a plugin withheld its result").
  *types*
- **Name the rule and the fix in the deny reason.** The model reads the reason
  as the tool's error; a bare "blocked" makes it retry blind.
- **Match command words, not substrings.** `playwright` as a substring also
  catches `rg playwright src/` and `bun add puppeteer`. Split on `&&`, `;`,
  `|` and check the first word of each part (after a `bunx`/`npx`). A deny-list
  on spellings still leaks (`env rm`, a script that calls the tool): accept it
  and say so, or use an allow-list.
- **Hook the event that sees every path.** Agent-model rules belong on
  `agent.spawn` (`e.model`), not the `Agent` tool: a workflow script's `agent()`
  never goes through the Agent tool. *types*
- **Agent tool input fields** (*types*): `model?: "sonnet" | "opus" | "haiku" | "fable"`,
  `subagent_type`, `prompt`. **Skill:** `skill: string`. **Bash:** `command: string`.

## 5. State, files and logs

- **Module variables reset on every reload** (each edit reloads the mod). Keep
  anything that must survive in `$.state` (session) or `$.store` (across
  sessions), declared in the contract. *types*
- **Write with `update($, ref, fn)`**: it reads, writes with `ifVersion` and
  retries on a miss, so two parallel hook calls both land. *types*
- **Key per-loop state by `agentId`** (`main` when absent). Every event inside a
  subagent carries its `agentId`. *types*
- **`$.fs` has `read` and `write`, no append.** Appending is read, add, write the
  whole file. *types*
- **`$.fs.read` rejects a missing file and a file over 4 MiB.** Treat missing as
  empty, and cap any log you append to (we keep the newest 2,000 lines), or it
  will one day stop reading with no error you see. *types*
- **Use absolute paths: `${$.plugin.root}/...`.** A relative path resolves
  against whatever repo the session has open, and the types do not say `~` is
  expanded. *types*
- **Gitignore what a mod writes at runtime**, in the repo `.gitignore`:
  `**/.claude-plugin/types/` (engine-written), `logs/`, `*.log`, and any data
  file under `mods/*/`. Check each pattern with `git check-ignore -v <path>` on
  a throwaway file: our first `.claude-plugin/types/` matched only at the root.
  *measured*
- **Surfacing a problem to the person:** `$.ui.toast(text)` (transient) and
  `$.ui.status(text)` (stays until cleared with `undefined`). `$.ui.notice`
  only adds a line under an open tool call's dialog; it cannot announce
  anything from `session.start`. *types*

## 6. Probing: how to find out what really happens

Use a throwaway probe mod before a design depends on an engine behaviour. The
method that worked:

1. **Write the probe in the session's mods folder**, not the repo. Loading the
   `plugin-authoring` skill names that folder; the first write there makes the
   engine ask the person once whether to turn on mods written this session.
   Only the person can answer. Edits load when the turn ends, so a probe's
   effect is visible from the next turn on.
2. **One distinct marker per path** (`PROBE-SPAWN-4b8d`, `PROBE-TOOLCTX-9c1e`),
   so an answer says which path delivered it.
3. **Never tell the test agent the marker.** Ask it to quote every line that
   starts with `Probe marker:` from each place (system prompt, task message,
   after a tool call). A marker it quotes can only have come from its context.
4. **Log from the hooks to a file** (`/tmp/<probe>.log`) when the agent cannot
   be asked directly: a review agent reports findings, not what it read. Clear
   the log before each run. Have the marker text ask to be echoed at the end of
   the agent's output.
5. **Read the engine's skip notices**: a hook passed over by another plugin
   shows up only as a one-line notice.
6. **Clean up** the probe mod and its scratch files when done, after listing
   them.

Probe cost here: each subagent probe ran in about 8 seconds and about 28k
subagent tokens. *measured*

## 7. Testing a mod

- **Static, on every change:** `claude plugin validate mods/<name>`, then
  `tsc -p mods/<name>`. The engine writes the mod's `tsconfig.json` and type
  files only after the mod has loaded once (`claude --plugin-dir mods/<name>`);
  before that, use an outside tsconfig whose `include` lists the skill's
  `claude-code.d.ts` and the mod's `hooks/`. *measured*
- **Check tsc really read your file:** `tsc -p . --listFilesOnly`. And never
  pipe a check through `|| true`: it hides the exit code. *measured*
- **Unit tests:** `claude plugin test mods/<name>` runs `*.test.ts` with
  `test`, `expect`, `mock` from `claude-code/testing`. The test's own hooks
  stand for the engine beneath the mod; nothing else runs below. *types*
- **Every `$` call is an event a test can answer:** `on('fs.read')`,
  `on('fs.write')`, `on('ui.toast')`, `on('state.get')`. That is how a test
  keeps files in memory and observes toasts. `mock` covers `clock`, `store`,
  `env`, `session`. *types*
- **A test's `$` raises events directly:** `$.prompt.submit`, `$.agent.spawn`,
  `$.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })`,
  `$.turn.start`, `$.turn.complete`. *types*
- **Live checks** for what only a real session shows: reuse the probe method
  with a real line of the mod's own output as the marker.

## 8. Repo, publishing and process

- **This repo is a marketplace.** `.claude-plugin/marketplace.json` at the
  root lists a mod once it works: `{ "name": "<mod>", "source": "./mods/<mod>" }`.
  Install line: `/plugin install <mod> --marketplace talgolan/tg-claude-mods`.
  The repo is private. *types (reference.md), measured (validate)*
- **Develop from the folder:** `claude --plugin-dir mods/<name>` loads it for
  one session and reloads on save. A marketplace added as a folder
  (`claude plugin marketplace add <folder>`) is read in place; `/reload-plugins`
  picks up edits. *types (reference.md)*
- **Before any push, scan for what should not travel:** keys and tokens, and
  also employer-internal names. Our spec quoted an internal security plugin by
  name in engine messages; it had to be generalized, and because the name was
  already in an early commit, the tip fix alone was not enough. Scan the
  history (`git log -p`), not just the tree. *measured*
- **Design work happens in a spec at `mods/<name>/docs/specs/`**, written and
  committed one section at a time on a branch, reviewed with
  `/caveman:caveman-review` and approved before any code.
- **Verify every name in a spec against the types before relying on it.** In
  this project three calls were wrong on first draft: `$.ui.notice` from
  `session.start`, a `~/` path for `$.fs`, and the fable block on the `Agent`
  tool. Each was caught by reading the types or by review, never by guessing.

## 9. Open questions (re-check when they matter)

- Whether `turn.start` and `turn.complete` fire for forked skill agents. Docs
  say "main's or a subagent's"; not yet seen for a fork.
- Whether a Code Review workflow at `medium` or above has a fixed placeholder
  prompt (`agent.spawn` rewrite ignored). Untested.
- How compaction treats an agent's spawn message: if it is dropped, the
  spawn-time text goes with it.
- Whether `$.fs` expands `~`. Undocumented; use `$.plugin.root`.

## 10. Learned building the rules mod (2026-10-27)

- **One unmatched hook per event per module.** A second `on('agent.spawn', ...)`
  with no matcher fails the module's load: "registered twice without a
  matcher". Fold a guard into the one hook, or give one a matcher
  (`on('tool.call', { tool: 'Bash' }, ...)` beside an unmatched `tool.call` is
  fine). *measured*
- **A contract file must not end in `export {}`.** Validate refuses it: "a
  contract exports types and nothing else". *measured*
- **In a test, a mod's deny resolves; it does not reject.** `$.tool.call` and
  `$.agent.spawn` resolve `{ deny }`. *measured*
- **Seeding `state.get` for a key you also `update`:** answer the seed once and
  then `return next(e)`. A stand-in that returns the same version on every read
  makes `update` retry until it gives up ("written by another every time it was
  read"). *measured*
- **`on(...)` in a test must come before the first `$` call.** *measured*
- **`turn.start`/`turn.complete` do fire for forked skill agents** (`/code-review
  low`); this settles the first open question in section 9. *measured*
- **Headless live checks work:** `claude -p "<prompt>" --plugin-dir mods/<name>
  --allowedTools ...`. Put the prompt before `--allowedTools`, which takes every
  word after it. For a no-mod control run, drop `--plugin-dir`. *measured*

## 11. Learned making the rules mod user-owned (2026-11-29)

- **`hooks.json` `modules` holds at most one path.** `claude plugin validate`
  refuses a list of two. Call other files' functions from the one module.
  *measured*
- **A module may register only one matcher-less hook per event, counting every
  file it imports.** A second `session.start` fails the load ("registered
  twice without a matcher"). Put the second file's start-up work in a function
  and call it from the one hook. *measured*
- **A mod's own tool:** `await $.tool.register({ name, description, inputSchema,
  isDeferred: false })` inside the one `session.start` hook, served by a
  `tool.run` hook on `{ tool: 'mcp__<plugin>__<name>' }` returning
  `{ result, text }`. Give that hook a `.catch` or validate warns. *types,
  measured*
- **A markdown file `commands/<name>.md` in the plugin loads as
  `/<plugin>:<name>`.** Confirmed live with `claude --plugin-dir`; validate
  lists them as `commands: rules:init` and so on. Frontmatter `description`
  and `argument-hint`, body uses `$ARGUMENTS`. *measured*
- **`$.fs` reads and writes outside the plugin root** (here
  `~/.claude/rules/`, created on first write); get the home folder with
  `$.env.get('HOME')`. `$.fs.list` entries carry `name`, `kind`, `size`,
  `mtimeMs`. *measured*
- **A test module may import only code files and `claude-code`.** No
  `node:fs`, no `.md` (the error says "not named like code"), and the engine's
  tsconfig and validate both scan `tests/`. Checks that read markdown from disk
  go in a `bun:test` file outside `tests/` (here `checks/`) and run with
  `bun test mods/<name>/checks`. *measured*
- **The test kit's `$` only raises events** (`session.start`, `tool.call`,
  ...). To unit-test a function that takes the engine `$`, hand it a stub of
  just the nouns it touches (`env`, `fs`, `tool`); `tool.run` hooks do not
  fire under the kit. *measured*
- **An unmocked `$.store.get` in a hook throws under the kit,** and a
  `.catch(next)` around `prompt.submit` then drops the card. Put default
  `store.get`/`store.set`/`env.get`/`tool.register` stand-ins in the shared
  test helper. *measured*
- **Session transcripts** (`~/.claude/projects/<folder>/<id>.jsonl`): typed
  prompts are `{ type: 'user', message: { content: <string> } }`, tool results
  are `type: 'user'` rows whose content is an array starting with a
  `tool_result` block, and hook-injected context sits in separate
  `type: 'attachment'` rows. Read on four real sessions. *measured*
- **`tsc -p mods/<name> --noEmit` works with the global TypeScript 7 native
  build** and catches type errors that `validate` only reports as warnings,
  such as `noUncheckedIndexedAccess` on `array[0]`. *measured*
- **Claude Code loads `~/.claude/rules/*.md` itself,** recursively, at launch:
  a headless `claude -p` listed `~/.claude/rules/card.md` among the files in
  its context with the mod not involved. A file a mod also injects is
  therefore in context twice, and it keeps applying with the mod removed.
  Files that do not end in `.md` (a `.bak-<stamp>` backup) are not loaded, so
  the rules mod names its user card `card.txt`. *measured*
- **A `tool.check` hook may answer `{ decision: 'ask', reason }`,** which puts
  the call in front of the person. In a headless run nobody can answer, so
  the call is refused with that reason. Use it to gate a tool that reads the
  person's own data, so consent never rests on the model's compliance alone.
  *types, measured*
- **A registered tool must answer with a string (or array) `result`.** An
  object (`{}`) is refused at run time with "does not match its output
  shape", and no unit test sees it because `tool.run` does not fire under the
  kit. Check with `claude -p "<prompt>" --plugin-dir mods/<name>` on a tidy
  tree (a Stop hook that sees uncommitted changes can swallow the answer).
  *measured*
- **Driving an interactive session from tmux works for checks that need a
  real session:** `tmux new-session -d`, `send-keys -l` for the text and a
  separate `send-keys Enter` a moment later (an Enter sent in the same call
  was swallowed once), `capture-pane -p` to read. A fresh `HOME` forces a
  login, so use the real one and move the folder under test aside. *measured*
