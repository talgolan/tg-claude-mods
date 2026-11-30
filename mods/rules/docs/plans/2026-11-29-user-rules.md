# User-owned rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The rules mod reads the user's own `~/.claude/rules/card.md`, never overwrites it, and helps the user write and check it through `/rules:init`, `/rules:suggest`, `/rules:audit` and `/rules:help`.

**Architecture:** `hooks/register.ts` resolves the card (user file, else shipped), reads opt-in guards from `~/.claude/rules/guards.json`, and nudges first-run users. Two tools the mod registers (`recent_user_messages`, `check_card`) do the file work; four markdown commands tell the model how to run the interview, scan, audit and help, always asking before any write.

**Tech Stack:** TypeScript hooks module on the `claude-code` mod API, tests with `claude-code/testing` run by `claude plugin test mods/rules`, markdown plugin commands.

**Spec:** `mods/rules/docs/specs/2026-11-29-user-rules-design.md`

**Status:** executed 2026-11-29 on branch `rules-user-configurable` (plugin 0.3.0). Where the build differs from the text below, the spec is the authority and these notes are the record.

**Execution notes** (the plan text is left as written, so each line says what is true now):
- The user card is `card.txt`, not `card.md`, wherever the plan says `~/.claude/rules/card.md`. Claude Code loads every `.md` under `~/.claude/rules/` by itself (measured), which would double the card. The shipped default stays `mods/rules/card.md`.
- One hooks module and one matcher-less `session.start` hook only (measured with `claude plugin validate`). `tools.ts` exports `declareTools($)` and `serveTools(on)`, called from `register.ts`; it is not a second module.
- The content checks in Task 7 live in `mods/rules/checks/commands.spec.ts` and run with `bun test mods/rules/checks`: a plugin test module can import only code files, and the engine scans `tests/`.
- Task 4: the first-run offer is shown once ever. A mod cannot see a decline, so the "declined" flag in the spec became an `offered` flag set when the offer is shown (author accepted).
- A registered tool must answer `{ result: <string>, text }`; the plan's `{ result: {} }` is refused by the engine. The scan tool also has a `tool.check` hook that answers `ask`, so the engine asks the person first.
- Task 6 details: a malformed tag is ` [` plus a non-space with no closing `]`; a path is `~/…` or `/seg/seg…`, never a word with `:`; the plan's bad-card example was self-contradictory and the test uses rules 1, 2, 4, 5, 6. `hasRules` needs digits, a dot and a space.
- `resolveCard` returns an optional `reason` (`no-rules` or `unreadable`); `firstRun` is false for either, and when `HOME` is unset.
- A review by a fresh `claude-opus-5-5` agent added fixes beyond the plan: the scan filter (skill bodies, command wrappers, task notes), unreadable card or `guards.json`, the scan gate, `/rules:suggest` checking for a card first, and "applies from the next session" wording. The deferred minors (scan skips its own session, tail reads, no-rules and missing-rule findings, a reason per proposal) were fixed afterwards.
- One ruling stands as the spec words it: an unknown guard name is dropped and named in a toast, and the known guards still apply.

## Global Constraints

- User card path is `${HOME}/.claude/rules/card.md`; guards file `${HOME}/.claude/rules/guards.json` (`{ "enable": [...], "browserPath": "..." }`); log `${HOME}/.claude/rules/coverage.jsonl`. `HOME` comes from `$.env.get("HOME")` (literal name).
- Guard names are exactly `no-fable` and `browser-chromium`. No guards are active without `guards.json`. Deny text never cites a rule number.
- No code path writes `card.md` or `guards.json`. Only the model, inside a command the user ran and after the user's yes to the exact change, writes them. Session start, update and a declined interview leave both byte-equal.
- Scan: newest N sessions (default 5) across every folder under `${HOME}/.claude/projects/`, ordered by `mtimeMs` from `$.fs.list`; user text only; no tool-result rows; hook-injected text stripped; identical blocks de-duplicated.
- Card budget: about 4,000 characters (1,000 tokens).
- Plugin version bumps `0.2.6` to `0.3.0` in `mods/rules/.claude-plugin/plugin.json`.
- Existing rule and tag behaviour (`stripTags`, hard-block logic for hooks, coverage log format) is unchanged except where a task says so.
- Test baseline measured 2026-11-29 before any change: `claude plugin test mods/rules` gives 26 pass, 0 fail. Every task ends with that command and no earlier test may be skipped or weakened. (`bun test mods/rules` does not work outside the host.)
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
- Produces in `user-files.ts`: `hasRules(text: string): boolean` (true when some line starts with `<digits>.`). `stripTags` moves here from `register.ts` (same body), and `register.ts` re-exports it (`export { stripTags } from './user-files'`) so existing imports and tests keep working; `user-files.ts` must not import from `register.ts`.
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

### Task 4: First-run offer, default-change toast, log location

**Deviation from the approved spec, decided here:** the spec says declining the interview sets a flag in `$.store`. A mod cannot see what the user says to the model, so it cannot know a decline. Instead the offer is injected once ever (the flag is set when the offer is shown), and `/rules:help` and `/rules:init` stay available. Step 7 rewrites the spec paragraph to match; flag this to the author at review.

**Files:**
- Modify: `mods/rules/hooks/register.ts` (`prompt.submit` hook, `loadCard`, `appendLog` at line 87), `mods/rules/tests/rules.test.ts`, `mods/rules/docs/specs/2026-11-29-user-rules-design.md`

**Interfaces:**
- Consumes: `firstRun` and `home` from `resolveCard` (Task 2).
- Produces: `$.store` keys `offered` (boolean) and `shippedVersion` (string); constant `OFFER` (the context line below); module variable `logDir` used by `appendLog`.

- [ ] **Step 1: Write failing tests** (a `memStore(on)` helper in the test file backs `store.get`, `store.set` with a Map):
  - `F1`: no user card, store empty: the first `prompt.submit` context ends with `OFFER`, the second does not; exactly one toast mentions `/rules:init`.
  - `F2`: store already has `offered: true`: no `OFFER`, no toast.
  - `F3`: user card present: no `OFFER`, nothing written to `offered`.
  - `F4`: no user card, store `shippedVersion: '0.2.0'`, plugin manifest version `'0.3.0'`: one toast containing `0.3.0` and `/rules:init`, and the store now holds `'0.3.0'`. Same setup with a user card: no toast.
  - `F5`: `coverage.jsonl` is written at `/home/u/.claude/rules/coverage.jsonl`; with `HOME` unset it is written at `${plugin.root}/coverage.jsonl`.
- [ ] **Step 2: Run** `claude plugin test mods/rules`. Expected: F1-F5 FAIL.
- [ ] **Step 3: Implement.** `OFFER` is exactly: `rules: this user has no rules file of their own yet. Tell them once, in one sentence, that /rules:init builds one by interview and /rules:help explains the mod. Do not start the interview unless they ask.` It joins the first `prompt.submit` context after the card when `firstRun` is true and `$.store.get('offered')` is not true, then sets `offered`. On `session.start` with no user card, read the version from `${$.plugin.root}/.claude-plugin/plugin.json`; if the stored `shippedVersion` is defined and differs, toast ``Default rules changed in <version>. Run /rules:init to make your own set.``; always store the current version. `appendLog` writes to `${logDir}/coverage.jsonl` where `logDir` is `${home}/.claude/rules` or `$.plugin.root` when `home` is undefined.
- [ ] **Step 4: Run** `claude plugin test mods/rules`. Expected: all PASS.
- [ ] **Step 5: Commit** (`rules: first-run offer, default-change toast, log moves to the user folder`).
- [ ] **Step 6: Rewrite the spec's "First run" and "Declining" paragraphs** to the once-ever behaviour above, and the Testing paragraph's "declined interview" wording to "ignored offer".
- [ ] **Step 7: Commit** (`rules: spec follows once-ever offer`).

---

### Task 5: Tool `recent_user_messages` (the scan's reader)

**Measured on 4 real sessions in this repo's project folder** (jq over the `.jsonl` files): the user's typed prompts are rows `{ "type": "user", "message": { "content": <string> } }`; tool results are `type: "user"` rows whose `content` is an array starting with a `tool_result` block; hook-injected context (the rules card) sits in separate `type: "attachment"` rows. No typed user row contained `<system-reminder>`. So filtering by row type and content shape removes both the tool results and the injected text; no tag stripping is needed.

**Files:**
- Modify: `mods/rules/hooks/user-files.ts`, `mods/rules/tests/user-files.test.ts`, `mods/rules/hooks/register.ts` (calls `tools.ts` from its one `session.start` hook and its `register`; `hooks.json` allows only one module), `mods/rules/docs/specs/2026-11-29-user-rules-design.md` (How the scan works: say injected text is in attachment rows, measured)
- Create: `mods/rules/hooks/tools.ts`, `mods/rules/tests/tools.test.ts`

**Interfaces:**
- Produces in `user-files.ts`: `extractUserMessages(jsonl: string): string[]` (oldest first, de-duplicated, unparseable lines skipped).
- Produces in `tools.ts`: `declareTools($: EngineInterface): Promise<void>`, called and awaited from the existing `session.start` hook in `register.ts` (a module may register only one matcher-less `session.start` hook, and the tool must be registered before the first prompt), which calls `$.tool.register` for `recent_user_messages` (`isDeferred: false`, input `{ count?: integer }`, default 5, clamped to 1-50) and `serveTools(on: On): void`, called from `register`, serves it from a `tool.run` hook on `{ tool: 'mcp__rules__recent_user_messages' }`. Read `ToolSpec` and the `tool.run` result type in the types file before writing it. The answer is plain text: one block per session, newest session first, each headed `## <project folder> / <session id> / <ISO date>`, then one user message per paragraph. Total answer capped at 60,000 characters, ending with `[truncated]` when cut.

- [ ] **Step 1: Write failing pure tests** for `extractUserMessages`, with hand-written rows: a typed string row is kept; a `tool_result` array row, an `attachment` row, an `assistant` row and a `permission-mode` row are dropped; an array row with a `{ type: 'text', text }` block is kept; a half-cut line is skipped without throwing; the same text twice appears once.
- [ ] **Step 2: Write failing tool tests** in `tests/tools.test.ts` with a faked `fs.list` and `fs.read`: two project folders hold sessions with different `mtimeMs`; `count: 2` returns the two newest overall, from different folders, newest first; a missing `projects` folder returns the text `no sessions found` and does not throw; an answer over the cap ends in `[truncated]`; a session file larger than one chunk is read with `offset` and `length` and its messages are all returned.
- [ ] **Step 3: Run** `claude plugin test mods/rules`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement `extractUserMessages`.** Split on newlines, `JSON.parse` each in a try, keep rows with `type === 'user'` and either a string `message.content` or an array whose blocks are all `type: 'text'` (join their text), drop blank text, de-duplicate with a `Set`.
- [ ] **Step 5: Implement the tool.** List `${home}/.claude/projects`, list each folder, keep `.jsonl` files, sort by `mtimeMs` descending, take `count`. Read each file in 4 MiB `$.fs.read` ranges (`offset`, `length`) and join the text; a cut multibyte character becomes U+FFFD, and a line it breaks fails to parse and is skipped.
- [ ] **Step 6: Run** `claude plugin test mods/rules`. Expected: all PASS. Also run `claude plugin validate mods/rules` and paste its output.
- [ ] **Step 7: Commit** (`rules: tool that reads the user's recent messages across projects`).

---

### Task 6: Tool `check_card` (the audit's mechanical checks)

Only what code can decide goes here. Clarity, relevance, conflicts and accuracy stay with the model in `commands/audit.md` (Task 7).

**Files:**
- Modify: `mods/rules/hooks/user-files.ts`, `mods/rules/hooks/tools.ts`, `mods/rules/tests/user-files.test.ts`, `mods/rules/tests/tools.test.ts`

**Interfaces:**
- Consumes: `hasRules` and `stripTags` from `user-files.ts` (Task 2), the tool registration pattern from Task 5.
- Produces in `user-files.ts`: `type Finding = { rule?: number; kind: 'numbering' | 'duplicate' | 'size' | 'structure' | 'missing-path'; message: string }` and `checkCard(text: string, exists: (path: string) => boolean): Finding[]`. `text` is the raw card (tags still on); `exists` is already home-expanded by the caller.
- Produces in `tools.ts`: tool `check_card` (no input). It reads the user card; with none it answers `no user card; nothing to check`. Otherwise it answers one line per finding, `rule <n>: <kind>: <message>` (no rule number for card-wide findings), or `no mechanical problems`. Paths in rules are checked with `$.fs.exists` and passed through `exists` synchronously by pre-resolving them before calling `checkCard`.

Check definitions, all on the raw text:
- `structure`: the first line is a header (does not start with a digit); a rule line containing ` [` but not ending in `]` is a malformed tag.
- `numbering`: rule numbers are not exactly 1..n in order (report each gap and each repeat).
- `duplicate`: two rules whose text, lowercased with runs of spaces collapsed and tags removed, is identical.
- `size`: the tag-stripped card is over 4,000 characters; the message gives the count and names the three longest rules by number.
- `missing-path`: a word in a rule that starts with `/` or `~/`, is at least 4 characters, and is not part of a URL (`://` before it), for which `exists` is false.

- [ ] **Step 1: Write failing tests.** A good card (header, rules 1-3, a real-looking path that `exists` says is present) gives `[]`. A deliberately bad card must produce exactly these findings, derived by hand from the card text: rules numbered `1, 2, 4` (one `numbering` finding naming 3), rules 2 and 4 identical (one `duplicate`), a line `3. Run /nope/x.sh [src` (one `missing-path` for `/nope/x.sh`, one `structure` for the open tag), and padding to 4,200 characters (one `size`). Each finding kind has its own single-purpose test as well, so a failing check names itself.
- [ ] **Step 2: Run** `claude plugin test mods/rules`. Expected: FAIL.
- [ ] **Step 3: Implement `checkCard`** to the definitions above, then the `check_card` tool.
- [ ] **Step 4: Run** `claude plugin test mods/rules`. Expected: all PASS.
- [ ] **Step 5: Commit** (`rules: tool for the audit's mechanical checks`).

---

### Task 7: The four commands and the shipped default card

**Files:**
- Create: `mods/rules/commands/init.md`, `suggest.md`, `audit.md`, `help.md`, `mods/rules/tests/commands.test.ts`
- Modify: `mods/rules/card.md` (replaced by the 12 generic rules below)

**Interfaces:**
- Consumes: tools `mcp__rules__recent_user_messages` and `mcp__rules__check_card` (Tasks 5, 6); the spec sections "First run and /rules:init", "/rules:suggest", "Approval", "Writing good rules", "/rules:audit", "/rules:help".
- Produces: slash commands `/rules:init`, `/rules:suggest [N]`, `/rules:audit`, `/rules:help` (Task 1 confirmed they load under these names). Each file has frontmatter `description` (one line) and, for suggest, `argument-hint: [N]`.

Every command that can lead to a write states, in its own words, the Approval rules from the spec: one change per question, the user's yes to that exact text, then the full card or a diff and a second yes, a timestamped backup of an existing file first, an unclear reply is a no, never write otherwise.

- [ ] **Step 1: Write `commands/help.md`.** Body: the seven items of the spec's "/rules:help" section as the text the model prints verbatim, tool calls forbidden. No other behaviour.
- [ ] **Step 2: Write `commands/init.md`** with these ordered steps as instructions to the model: (1) if `~/.claude/rules/card.md` exists, say so and ask before continuing; (2) ask the open question `What kind of work do you mostly do with Claude?`, follow up one question at a time until it can describe the user's work and preferences in a few lines, say that summary back and ask if it is right; (3) ask the scan consent line from the spec ("Scan your 5 most recent sessions, from any project, for rules you keep correcting? Your messages in them go to the model you are using now."), and only on a yes call `recent_user_messages` with `count: 5` and pass the profile into its own judgement of which corrections are lasting preferences; (4) start from the shipped generic rules, propose each drop, edit or addition as its own yes/no question held to the "Writing good rules" bar, each suggested rule carrying its count and one example; (5) show the full card, get a second yes, back up any existing file, write `~/.claude/rules/card.md`; (6) ask about `guards.json` only if the user mentioned a model or browser restriction.
- [ ] **Step 3: Write `commands/suggest.md`**: `$ARGUMENTS` is `N` (default 5); the same consent line with N; call `recent_user_messages`; propose candidate rules for repeated corrections only, each with count and example, skipping any a card rule already covers; one yes/no per candidate; append accepted ones as the next numbers; show the full card, second yes, backup, write.
- [ ] **Step 4: Write `commands/audit.md`**: call `check_card` and report its findings; then judge, rule by rule, clarity (two readings, more than one instruction, undefined terms), relevance (to the user's work as they describe it), conflicts, and accuracy beyond paths; offer the optional scan only after the consent line; present every finding with a proposed fix; apply a fix only through the Approval flow.
- [ ] **Step 5: Write the failing tests** in `tests/commands.test.ts` reading files with `$.fs`: `commands/help.md` mentions `/rules:init`, `/rules:suggest`, `/rules:audit`, `/rules:help`, `~/.claude/rules/card.md` and `guards.json`; for every `*.md` listed in `commands/`, `/rules:<name>` appears in `help.md` (the drift test promised in the spec); shipped `card.md` has `hasRules`, is under 4,000 characters, and `checkCard(text, () => true)` returns `[]`; every command file that can write (`init`, `suggest`, `audit`) contains the words `second yes` or its equivalent phrase `show the full card`, and `backup`.
- [ ] **Step 6: Run** `claude plugin test mods/rules`. Expected: the card test FAILS (the old card has 21 rules and source tags; the test asserts exactly 12 rules and no `[` tag at line ends) and the drift test FAILS until all four command files exist.
- [ ] **Step 7: Replace `card.md`** with exactly this text (no source tags):

```
RULES (every message)
1. A rule is unclear, two conflict, or a requirement is ambiguous: stop and ask one specific question. Never pick silently.
2. Verify APIs, flags, keys in source. No recall. New dependency: stop and ask.
3. Simplest solution, smallest diff. Reuse an existing helper before writing one. No over-engineering, no drive-by refactors; mention, don't fix.
4. Widening a validated range: grep whole repo for the old constraint.
5. Bug: reproduce it first. The fix gets a test that fails before, passes after.
6. Tests must be able to fail. Never weaken or skip one.
7. Auth, crypto, secrets, SQL, input: minimum code, flag for review.
8. Delegation: whoever hands work to a subagent or other process owns watching it. Monitor until done, confirm it is alive and progressing, and act on a hang, stall or silent stop (restart, take over or report) instead of waiting.
9. Long docs to disk piece by piece; commit each on a non-default branch. Spec or plan: get it reviewed, apply findings, then ask approval.
10. Git: commit or push only when asked (rule 9 excepted). On the default branch, branch before the first commit; one topic per branch. After a merge, confirm no stray branches remain.
11. Before any push: scan the diff for secrets and internal names.
12. Done: run build, tests, linter and paste real output before claiming it. Close with what changed, verified, assumed, unsure.
```

- [ ] **Step 8: Run** `claude plugin test mods/rules`. Expected: all PASS.
- [ ] **Step 9: Commit** (`rules: init, suggest, audit and help commands; shipped card is the 12 generic rules`).

---

### Task 8: Migrate the author, human check, docs, release

**Files:**
- Modify: `mods/rules/.claude-plugin/plugin.json` (version `0.3.0`), `docs/building-mods.md`
- Create: `mods/rules/scripts/manual-test-rules-init.zsh`

**Order matters:** Step 1 happens before any `/plugin update` to this version. The shipped card shrinks to 12 rules in Task 7, so without the author's own file the author's live rules would drop from 21 to 12.

- [ ] **Step 1: Ask the author for a yes, then create their own files.** These write outside the repo, so ask first and say what they are. `card.md` is the pre-change card from `main` (`git show main:mods/rules/card.md > ~/.claude/rules/card.md`, creating the folder with `mkdir -p`); `guards.json` is `{ "enable": ["no-fable", "browser-chromium"], "browserPath": "/Applications/Chromium.app/Contents/MacOS/Chromium" }`. Read both back and confirm the card is byte-equal to `main`'s.
- [ ] **Step 2: Bump `plugin.json` to `0.3.0`.**
- [ ] **Step 3: Write `scripts/manual-test-rules-init.zsh`** per card rule 13. It first asks for a yes to move `~/.claude/rules` to `~/.claude/rules.testbak` (so the run is a fresh-user run) and restores it in the EXIT trap whatever happens. It starts `claude --plugin-dir "$PWD/mods/rules"`, then asks y/n, logging each answer: (1) the offer line appeared once, and not on a second prompt; (2) `/rules:help` printed the seven items and `/rules:init` was in them; (3) `/rules:init` asked the work question first and the scan consent line second; (4) after answering n to the scan and no to the final write, `~/.claude/rules/card.md` does not exist (the script checks this itself and logs it); (5) a second `/rules:init` run, accepting, created the file and the backup rule held on a third run; (6) `/rules:suggest 2` showed the consent line naming "any project"; (7) after the person edits one rule in the file to cite `/nope/x.sh`, `/rules:audit` flagged it; (8) at no point was a rule changed without a per-change yes.
- [ ] **Step 4: Hand the script to the author;** read the log yourself. Any n or FAIL: stop and report.
- [ ] **Step 5: Add measured notes to `docs/building-mods.md`** (marked *measured* or *types*): a mod registers tools with `$.tool.register` and commands as markdown files under `commands/` (named `/<plugin>:<file>`, per Task 1's result); `$.fs` reads and writes outside the plugin root (Task 1); `FsEntry` carries `mtimeMs`; the transcript row shapes from Task 5; `claude plugin test <dir>` and `claude plugin validate <dir>` as the check commands.
- [ ] **Step 6: Final verification,** pasting real output: `claude plugin test mods/rules`, `claude plugin validate mods/rules`, `git status -sb`, and the diff scanned for secrets and internal names (card rule 11 equivalent, rule 20).
- [ ] **Step 7: Flag for human security review** in the closing report: the scan sends the user's own messages from every project to the model after a yes; the model writes into a file that is injected on every prompt; the mod reads `~/.claude/projects`. Say what was assumed and what could not be run.
- [ ] **Step 8: Commit,** then wait. Push, PR and the `rules-v0.3.0` tag only on the author's "merge it".
