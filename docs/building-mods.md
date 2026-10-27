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
