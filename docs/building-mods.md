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
