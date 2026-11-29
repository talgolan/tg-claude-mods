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

### Task 1: Probes (gate for everything after)

Settles the two unverified items in the spec. If either fails, stop and report: the design needs rework before any other task.

**Files:**
- Create: `mods/rules/hooks/probe.ts`, `mods/rules/commands/probe.md`, `mods/rules/scripts/manual-test-rules-probe.zsh` (all deleted at the end of this task)
- Modify: `mods/rules/hooks/hooks.json` (add `./probe.ts` to `modules`, removed again at the end), `mods/rules/docs/specs/2026-11-29-user-rules-design.md` (Unverified section)

**Interfaces:**
- Produces: a recorded yes or no for (a) `$.fs` writing and listing under `${HOME}/.claude`, (b) a markdown file `commands/probe.md` appearing as `/rules:probe`.

- [ ] **Step 1: Write the probe module.** `hooks/probe.ts` exports `register: Register`. On `session.start`, after `next(e)`, it gets `HOME` with `$.env.get("HOME")`, then tries in separate try blocks: `$.fs.write(`${home}/.claude/rules/.probe`, 'x')`, `$.fs.read` of it back, and `$.fs.list(`${home}/.claude/projects`)`. It logs one line with `$.ui.log`: `probe: home=<v> write=OK|<error> read=OK|<error> list=<count>|<error>`.
- [ ] **Step 2: Write `commands/probe.md`** with a one-line description frontmatter and the body "Reply with exactly: PROBE-OK".
- [ ] **Step 3: Write `scripts/manual-test-rules-probe.zsh`** per card rule 13 (`#!/bin/zsh`, `set -eu`, log to `logs/manual-test-rules-probe-<YYYYmmdd-HHMMSS>.log`, `trap` EXIT printing PASS or FAIL, `logs/` already in `.gitignore`). It runs `claude --plugin-dir "$PWD/mods/rules"`, then asks y/n: "Did a 'probe: write=OK read=OK list=<n>' line appear?" and "Did /rules:probe appear in the typeahead and answer PROBE-OK?". Any n makes it FAIL.
- [ ] **Step 4: Hand the script to the user.** They run it and say done. Read the log yourself.
- [ ] **Step 5: Gate.** Both y: continue. Any n: stop, report the log lines, do nothing further. If only (b) failed, the fallback is `$.command.register({ name })` with names `rules-init` etc. served by a `command.run` hook returning `{ text, context }`; report that instead of switching silently.
- [ ] **Step 6: Clean up and record.** Delete the three probe files, remove `./probe.ts` from `hooks.json`. In the spec's Unverified section replace the two items with the measured results (mark them *measured*), and note that `FsEntry` carries `mtimeMs`, so no `$.fs.stat` is needed to order sessions.
- [ ] **Step 7: Commit** (`rules: probe results, fs outside plugin root and markdown commands`).

---

### Task 2: Resolve the user's card

**Files:**
- Modify: `mods/rules/hooks/register.ts` (`loadCard`, line 61 onward), `mods/rules/tests/rules.test.ts` (`disk` and `engine` helpers, new tests)
- Create: `mods/rules/hooks/user-files.ts`, `mods/rules/tests/user-files.test.ts`

**Interfaces:**
- Produces in `user-files.ts`: `hasRules(text: string): boolean` (true when some line starts with `<digits>.`).
- Produces in `register.ts`: `resolveCard($: EngineInterface): Promise<{ text: string | undefined; source: 'user' | 'shipped' | 'none'; home: string | undefined }>`, and an exported module flag `firstRun: boolean` (true unless `source === 'user'`) that Task 4 reads.

- [ ] **Step 1: Make the test helpers path-aware.** `disk(on, files)` matches an exact `e.path` key first and falls back to the basename, so existing tests keep working while new ones can hold a user card and a shipped card both named `card.md`. `engine(on, home = '/home/u')` also hooks `env.get` to return `{ value: home }` (pass `undefined` for the unset case).
- [ ] **Step 2: Write the failing tests** in `tests/rules.test.ts`, each as `test('U20 …', async ($, on) => …)` in the file's style:
  - `U20 user card wins`: files hold `/home/u/.claude/rules/card.md` = `'RULES\n1. Mine.\n'` and shipped `card.md` = `CARD_MD`; after `session.start` and `prompt.submit` the context holds `'RULES\n1. Mine.'` and never `CARD`.
  - `U21 missing user card falls back`: only the shipped file; context holds `CARD`.
  - `U22 HOME unset`: `env.get` gives `undefined`; shipped card injected; exactly one toast containing `HOME`.
  - `U23 empty user card`: user file is `'RULES\n'`; nothing injected; status contains `no rules`; the shipped card is not used.
  - `U24 nothing writes the card`: after `session.start` the recorded `fs.write` paths contain neither `/card.md` nor `guards.json`.
- [ ] **Step 3: Run:** `claude plugin test mods/rules`. Expected: U20-U24 FAIL, existing tests PASS.
- [ ] **Step 4: Write `hasRules` in `user-files.ts`** and its test in `user-files.test.ts` (`'RULES\n'` false, `'RULES\n1. A.\n'` true, `'1.5 is not a rule'` false).
- [ ] **Step 5: Implement `resolveCard`** per the signature: `$.env.get("HOME")`, read `${home}/.claude/rules/card.md`; on read failure or undefined home use `${$.plugin.root}/card.md`. Run `stripTags`. A user file with `!hasRules` gives `source: 'none'`. `loadCard` calls it, sets `card`, `firstRun`, and the existing toast or status for the failure cases.
- [ ] **Step 6: Run:** `claude plugin test mods/rules`. Expected: all PASS.
- [ ] **Step 7: Commit** (`rules: read the user's card first, shipped card as fallback`).

---

### Task 3: Opt-in guards from `guards.json`

**Files:**
- Modify: `mods/rules/hooks/register.ts` (constants at lines 22-33, `isBrowserCommand` and `usesChromium`, the `tool.call` and `agent.spawn` hooks), `mods/rules/tests/rules.test.ts` (the existing browser and fable tests, lines 231-300)
- Modify: `mods/rules/hooks/user-files.ts`, `mods/rules/tests/user-files.test.ts`

**Interfaces:**
- Consumes: `resolveCard`'s home lookup from Task 2 (extract a small `homeOf($): Promise<string | undefined>` if both need it).
- Produces in `user-files.ts`: `parseGuards(text: string): { enable: ReadonlySet<'no-fable' | 'browser-chromium'>; browserPath?: string; problem?: string }`. Invalid JSON, a non-object, or `enable` not an array of strings gives an empty `enable` and a `problem` string. Unknown names are dropped and named in `problem`.
- Produces in `register.ts`: `isBrowserCommand(command: string, browserPath: string): boolean` (the hardcoded `CHROMIUM` constant is deleted); module variable `guards` set on `session.start`.

- [ ] **Step 1: Write failing pure tests** for `parseGuards`: `''` gives empty set and no problem; `'{"enable":["no-fable"]}'` gives that set; `'not json'`, `'{"enable":"no-fable"}'` and `'[]'` each give an empty set and a `problem`; `'{"enable":["x"]}'` gives an empty set and a `problem` naming `x`.
- [ ] **Step 2: Write failing hook tests** in `rules.test.ts`:
  - `G1`: no `guards.json`: `gsd-browser open x` and `playwright test` are not denied; an Agent spawn with `model: 'fable'` is not denied.
  - `G2`: `enable: ["no-fable"]`: a `fable` spawn is denied with `FABLE_DENY`; a `sonnet` spawn passes.
  - `G3`: `enable: ["browser-chromium"], browserPath: "/p/Chromium"`: `playwright test` and a bare `gsd-browser open x` are denied; `gsd-browser open x --browser-path /p/Chromium` passes.
  - `G4`: `browser-chromium` with no `browserPath`: `playwright test` passes; exactly one toast mentions `browserPath`.
  - `G5`: invalid JSON: nothing denied, exactly one toast.
  - `G6`: the deny strings in `G2` and `G3` contain neither `rules 12` nor `rules 14`.
- [ ] **Step 3: Run** `claude plugin test mods/rules`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement `parseGuards`**, then in `register.ts` read `${home}/.claude/rules/guards.json` on `session.start` (a missing file means no guards and no toast; an unreadable or invalid one means no guards and one toast with `problem`). `BROWSER_DENY` becomes a function of `browserPath`: `browser automation runs only through gsd-browser with --browser-path <browserPath> on every call; never another browser tool.` `FABLE_DENY` becomes `the fable model alias is blocked by your guards.json.` The Bash hook denies only when `browser-chromium` is enabled and `browserPath` is set; `agent.spawn` denies `fable` only when `no-fable` is enabled. The fail-closed `.catch(guardFailed)` stays on both.
- [ ] **Step 5: Update the existing browser and fable tests** to enable the guards through a `guards.json` in the `disk` map and to expect the new deny strings. Each must still assert a deny; none is deleted or skipped. State this in the commit message.
- [ ] **Step 6: Run** `claude plugin test mods/rules`. Expected: all PASS.
- [ ] **Step 7: Commit** (`rules: guards are opt-in through guards.json, deny text without rule numbers`).

---
