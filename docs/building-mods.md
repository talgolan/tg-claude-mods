# Building Claude Code mods: what we learned

Lessons from building the `rules` mod (2026-10-27), on Claude Code 2.1.311.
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
