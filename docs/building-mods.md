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
