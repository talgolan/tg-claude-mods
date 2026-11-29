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
