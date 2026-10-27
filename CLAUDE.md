# tg-claude-mods

A repo of Claude Code mods, one per folder under `mods/<name>/`. The root is a
plugin marketplace (`.claude-plugin/marketplace.json`).

Before designing, writing or debugging any mod here, read
`docs/building-mods.md`. It records what the mod API really does on this
machine: which injection hooks work and which are blocked, validator rules,
guard and state patterns, how to probe engine behaviour, and how to test.

When a new mod teaches something that file does not say, add it there, marked
*types* (read from `claude-code.d.ts`) or *measured* (seen in a live session).
