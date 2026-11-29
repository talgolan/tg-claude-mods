# User-owned rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The rules mod reads the user's own `~/.claude/rules/card.md`, never overwrites it, and helps the user write and check it through `/rules:init`, `/rules:suggest`, `/rules:audit` and `/rules:help`.

**Architecture:** `hooks/register.ts` resolves the card (user file, else shipped), reads opt-in guards from `~/.claude/rules/guards.json`, and nudges first-run users. Two tools the mod registers (`recent_user_messages`, `check_card`) do the file work; four markdown commands tell the model how to run the interview, scan, audit and help, always asking before any write.

**Tech Stack:** TypeScript hooks module on the `claude-code` mod API, tests with `claude-code/testing` run by `claude plugin test mods/rules`, markdown plugin commands.

**Spec:** `mods/rules/docs/specs/2026-11-29-user-rules-design.md`

## Global Constraints

- User card path is `${HOME}/.claude/rules/card.md`; guards file `${HOME}/.claude/rules/guards.json` (`{ "enable": [...], "browserPath": "..." }`); log `${HOME}/.claude/rules/coverage.jsonl`. `HOME` comes from `$.env.get("HOME")` (literal name).
- Guard names are exactly `no-fable` and `browser-chromium`. No guards are active without `guards.json`. Deny text never cites a rule number.
- No code path writes `card.md` or `guards.json`. Only the model, inside a command the user ran and after the user's yes to the exact change, writes them. Session start, update and a declined interview leave both byte-equal.
- Scan: newest N sessions (default 5) across every folder under `${HOME}/.claude/projects/`, ordered by `mtimeMs` from `$.fs.list`; user text only; no tool-result rows; hook-injected text stripped; identical blocks de-duplicated.
- Card budget: about 4,000 characters (1,000 tokens).
- Plugin version bumps `0.2.6` to `0.3.0` in `mods/rules/.claude-plugin/plugin.json`.
- Existing rule and tag behaviour (`stripTags`, hard-block logic for hooks, coverage log format) is unchanged except where a task says so.
- Shell is zsh; every shell step in this plan is one command per call.

## Review Focus

- `~/.claude/rules/` does not exist yet: first `$.fs.write` must create it (the types say `write` creates directories) and `$.fs.list` on a missing `~/.claude/projects` must not crash the scan.
- `HOME` unset: card falls back to shipped, log stays in the plugin root, toast once.
- A session file over 4 MiB: read in chunks; a half-cut line at a chunk edge must not be parsed as a message.
- A user file that is empty or only a header: treat as no rules, say so, do not fall back silently to the shipped card.
- `guards.json` that is not valid JSON or has `enable` as a string: no guards, one toast, never a crash and never a half-applied set.

## File Structure

| File | Responsibility |
|------|----------------|
| `hooks/register.ts` | modify: card resolution, guards wiring, first-run nudge, log path |
| `hooks/user-files.ts` | create: pure helpers `parseGuards`, `checkCard`, `extractUserMessages` (no `$`) |
| `hooks/tools.ts` | create: registers and serves the two tools |
| `commands/init.md`, `suggest.md`, `audit.md`, `help.md` | create: the four slash commands |
| `card.md` | modify: shrink to the 12 generic rules |
| `tests/rules.test.ts` | modify: path-aware `disk` helper, updated deny text |
| `tests/user-files.test.ts` | create: pure-helper tests |
| `scripts/manual-test-rules-probe.zsh`, `manual-test-rules-init.zsh` | create: human checks (card rule 13) |

---
