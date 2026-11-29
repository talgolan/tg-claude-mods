# Rules mod: user-owned rules, interview and suggestions

Date: 2026-11-29. Status: draft, not yet approved.

## Intent

The rules mod injects a card of standing rules into every Claude Code loop
and blocks two things by hand. Both the card and the blocks are the author's
opinions. Someone else installing the mod gets rules they did not choose, and
if they edit them, a plugin update replaces the edit.

This change makes the rule set the user's. The mod ships a neutral starting
point, keeps the user's rules out of reach of updates, and helps them write
their own.

## Goals

- The user's rules live in `~/.claude/rules/card.md`. A plugin update never
  writes there.
- A fresh install works with no setup: if the user file is missing, the mod
  injects a shipped default card of generic rules.
- When the user file is missing, the mod starts an interview that builds it.
- `/rules:init` runs that interview on demand. `/rules:suggest` proposes new
  rules from recent sessions. Both read the 5 most recent sessions by default.

## Non-goals

- No merging of shipped rules into the user's file after an update. The user
  file is theirs; a new shipped default is not pushed into it.
- No automatic writes to the user file without the user saying yes to the
  content.
- No hard blocks in the default install (see Open questions for the author's
  own).

## Anti-goals

- An update that silently changes what a user's agent is told to do.
- A scan of past sessions that sends transcript text off the machine without
  the user having agreed to it first.

## Approaches

How the user's rules are stored and how updates leave them alone.

- **A. User file, shipped card as fallback (chosen).** The mod reads
  `~/.claude/rules/card.md` if it exists, else the shipped `card.md` in the
  plugin. An update replaces only the shipped card. Smallest change: it
  touches `loadCard` and little else. Cost: a user who copied the defaults
  never sees defaults added later.
- **B. Layered rules.** Shipped card is the base; a user file adds rules and
  switches shipped ones off by ID. New defaults arrive on update. Needs stable
  rule IDs and merge logic; behaviour is harder to predict.
- **C. Copy on first run.** A is plus a seed copy of the default into the user
  folder and a toast when the shipped card changes. A bit more code than A.

A was recommended and the author's requested paths (`~/.claude/rules/card.md`,
`/rules:init`, `/rules:suggest`) match it. C's "new defaults" toast can be
added later if users ask for it.

## Loading

- On `session.start` the mod resolves the home directory with
  `$.env.get("HOME")` and reads `${HOME}/.claude/rules/card.md`. Missing file:
  read `${$.plugin.root}/card.md` and mark the session "first run".
- Tag stripping (`stripTags`) applies to both, unchanged.
- The user file is plain text in the same format as today: a header line, then
  numbered rules, optional trailing `[source]` tags.
- If neither file reads, behaviour is as today: toast plus status line, no
  rules injected.
- `coverage.jsonl` moves from the plugin root to `~/.claude/rules/` so an
  update no longer erases it.

## Unverified

- Whether `$.fs` may read and write outside `$.plugin.root`. The types give
  absolute paths but do not say what is permitted. A probe comes first; if
  access is refused, this design needs rework before any code.
- Whether a plugin that ships hooks can also ship skills and commands
  (`/rules:init`, `/rules:suggest`) in the same folder.
