# Rules mod: user-owned rules, interview and suggestions

Date: 2026-11-29. Status: open questions decided 2026-11-29, awaiting approval.

## Intent

The rules mod injects a card of standing rules into every Claude Code loop
and blocks two things by hand. Both the card and the blocks are the author's
opinions. Someone else installing the mod gets rules they did not choose, and
if they edit them, a plugin update replaces the edit.

What the mod is for, in the author's words: it identifies and codifies the
user's preferences for working with LLMs. It looks for situations where the
user repeatedly corrects the LLM to steer it, and turns those corrections
into standing rules. Injecting a card is the delivery mechanism; finding the
rules is the point. The commands below serve that loop: `/rules:init` and
`/rules:suggest` find and write rules, `/rules:audit` checks them, and
`/rules:help` explains the loop.

This change makes the rule set the user's. The mod ships a neutral starting
point, keeps the user's rules out of reach of updates, and helps them write
their own.

## Goals

- The user's rules live in `~/.claude/rules/card.txt`. A plugin update never
  writes there.
- A fresh install works with no setup: if the user file is missing, the mod
  injects a shipped default card of generic rules.
- When the user file is missing, the mod starts an interview that builds it.
- `/rules:init` runs that interview on demand. `/rules:suggest` proposes new
  rules from recent sessions. Both read the 5 most recent sessions by default.
- `/rules:audit` checks the user's rules for accuracy, clarity, relevance,
  conflicts and size, and proposes fixes.
- No rule is added, edited or deleted without the user's approval of that
  exact change.
- `/rules:help` explains what the mod is for and how it works, in plain
  words, to someone who has never seen it.

## Non-goals

- No merging of shipped rules into the user's file after an update. The user
  file is theirs; a new shipped default is not pushed into it.
- No automatic writes to the user file without the user saying yes to the
  content.
- No hard blocks in the default install. Blocks are opt-in per user through
  `guards.json` (see Hard blocks).

## Anti-goals

- An update that silently changes what a user's agent is told to do.
- A scan of past sessions that sends transcript text off the machine without
  the user having agreed to it first.

## Approaches

How the user's rules are stored and how updates leave them alone.

- **A. User file, shipped card as fallback (chosen).** The mod reads
  `~/.claude/rules/card.txt` if it exists, else the shipped `card.md` in the
  plugin. An update replaces only the shipped card. Smallest change: it
  touches `loadCard` and little else. Cost: a user who copied the defaults
  never sees defaults added later.
- **B. Layered rules.** Shipped card is the base; a user file adds rules and
  switches shipped ones off by ID. New defaults arrive on update. Needs stable
  rule IDs and merge logic; behaviour is harder to predict.
- **C. Copy on first run.** A is plus a seed copy of the default into the user
  folder and a toast when the shipped card changes. A bit more code than A.

A was recommended and the author's requested paths (`~/.claude/rules/card.txt`,
`/rules:init`, `/rules:suggest`) match it. C's "new defaults" toast can be
added later if users ask for it.

## Loading

- On `session.start` the mod resolves the home directory with
  `$.env.get("HOME")` and reads `${HOME}/.claude/rules/card.txt`. Missing file:
  read `${$.plugin.root}/card.md` and mark the session "first run". If
  `HOME` comes back `undefined`, treat the user file as missing and toast at
  each session start (a reload counts as one).
- The user card is `card.txt`, not `card.md`. *Measured:* Claude Code loads
  every `.md` under `~/.claude/rules/` by itself, so a `card.md` would sit in
  context twice and keep applying with the mod removed. A `card.txt` and its
  `card.txt.bak-<stamp>` backups are not loaded.
- A user card that exists but cannot be read is not a missing card: the mod
  injects nothing, says so on the status line, and makes no first-run offer.
  The same holds for `guards.json` (one toast, no guards).
- Tag stripping (`stripTags`) applies to both, unchanged.
- The user file is plain text in the same format as today: a header line, then
  numbered rules, optional trailing `[source]` tags.
- If neither file reads, behaviour is as today: toast plus status line, no
  rules injected.
- A user on the shipped fallback is told when the defaults change. The mod
  keeps the last shipped-card version it showed in `$.store`; when the
  plugin version differs and no user file exists, it toasts once: "Default
  rules changed in <version>. Run /rules:init to make your own set." It
  changes nothing. A user with their own file is never told, since an update
  cannot affect them.
- `coverage.jsonl` moves from the plugin root to `~/.claude/rules/` so an
  update no longer erases it.

## Verified

- *Measured 2026-11-29* (probe, a live session with `--plugin-dir`): `$.fs`
  writes and reads under `${HOME}/.claude/rules/` outside the plugin root,
  and the folder is created as needed.
- *Measured 2026-11-29*: a markdown file `commands/<name>.md` in the plugin
  loads and is typed as `/rules:<name>`.
- *Types*: `$.fs.list` entries carry `mtimeMs`, so sessions are ordered
  without `$.fs.stat`.
- *Measured 2026-11-29* (`claude plugin validate`): `hooks.json` `modules`
  holds at most one path, and a module may register only one matcher-less
  `session.start` hook. Start-up work therefore goes through the one hook in
  `register.ts`.

## First run and /rules:init

**First run.** When the user file is missing, the mod injects the shipped
card as today and adds one line to the first prompt's context telling the
model to offer the interview. A toast points at `/rules:init`. Both happen
once ever: the mod sets an `offered` flag in `$.store` when it shows them. It
cannot see what the user says to the model, so it cannot know a decline and
asks only once. There is no offer when `HOME` is unset (no file to build) or
when the user file exists but has no rules. The mod cannot hold a
conversation itself, so the interview is the model following written
instructions.

**Interview.** The order is fixed:

1. **Profile first.** The opening question is open, with nothing to pick
   from: "What kind of work do you mostly do with Claude?" The model may ask
   follow-up questions to refine the answer (stack, shell, team or solo, how
   they use git, what an agent has done that annoyed them), one at a time,
   and stops when it can describe the user's work and preferences in a few
   lines. It says that summary back and asks if it is right.
2. **Scan consent** (see Past sessions), if the user wants it. The profile
   is given to the scan prompt as context, so the scan can tell a correction
   that reflects a lasting preference from one that belongs to a single task.
3. **Build the card.** The model starts from the shipped generic rules and
   uses the profile to propose drops, edits and additions (a user who writes
   Python gets no `bun` rule; a solo user may drop the delegation rule).
   Before writing, it shows the full card and asks for a yes.

The profile is not saved. It shapes this interview only; the card is what
persists. (My call: saving a profile is a second file to keep current, and
the card already records what the profile led to.)

**Ignoring or declining.** The mod writes nothing to the card either way. The
`offered` flag (a flag, not a rule) is already set when the offer is shown, so
the offer is not repeated. The shipped default keeps applying, and
`/rules:init` still works any time.

**An existing file.** `/rules:init` on a user file that exists asks first and
copies the old file to `card.txt.bak-<YYYYmmdd-HHMMSS>` before writing, so a
second run does not overwrite the first backup.

**Past sessions.** After the profile, and before any scan, the interview asks: "Scan your 5 most recent
sessions, from any project, for rules you keep correcting? Your messages in
them go to the model you are using now." A no skips the scan. A yes runs
the same pass as `/rules:suggest` and feeds its candidates into the
interview.

## /rules:suggest

`/rules:suggest [N]` reads the N most recent sessions (default 5), looks for
the user's own corrections and repeated instructions ("no, don't", "why did
you", "stop doing X", "always Y"), and proposes candidate rules. The user
accepts or rejects each. Accepted rules are appended to the user file as the
next numbers. Nothing is written without the yes.

**How the scan works.**
- Scope is every project (author's decision, 2026-11-29): session files are
  listed from every folder under `~/.claude/projects/` with `$.fs.list` and
  ordered by modification time, newest N overall. There is no current-project
  mode. Because that reads work from every project the user has, including
  other clients' and employers', the consent line names it (see Privacy).
- The mod reads user messages only, in chunks (a read is capped at 4 MiB). It
  drops tool-result rows, which hold most of the bytes and most of the
  secrets. Hook-injected text (this very card rides on every prompt) is not
  in user rows at all: *measured* on four real sessions, it sits in separate
  `attachment` rows, and typed prompts are `type: "user"` rows with string
  content. Filtering by row shape therefore leaves what the user typed; the
  mod also de-duplicates identical blocks.
- The model the user is working with reads the messages (the consent text
  says so) and finds recurring corrections, each with a count and one example.
  The count and example show the user why a rule was proposed.
- The session running the scan is skipped (it would read itself). Output cap:
  the newest N sessions, only the last 8 MiB of each file, and 60,000
  characters in all; once the answer is full, older sessions are not read.
- The scan tool is gated: a `tool.check` hook answers `ask`, so the engine
  asks the person before the call runs, whatever the model was told.

**Privacy.** Transcripts can hold secrets and internal names. The scan sends
only the user's own messages, only after a yes, and says so before it starts.
Accepted rules become text injected into every future prompt, and a model
wrote the candidate. So the user sees the exact wording of each rule before
accepting it, and nothing is appended unseen. This part needs security review
before release.

## Approval

**No rule is added, edited or deleted without the user's specific approval
of that exact change.** This holds for every path that can touch
`~/.claude/rules/card.txt` and `guards.json`: `/rules:init`, `/rules:suggest`,
`/rules:audit`, and anything later.

- Each change is shown as its own proposal: the new text, or old text beside
  new text, or the rule being removed, with the reason. The user answers yes
  or no to that change. A blanket "yes to all" does not count; the model asks
  again per change.
- Before the file is written, the mod shows the resulting full card or a diff
  against the file on disk, and the write follows a second yes.
- The mod never changes the user's files on its own: not on install, not on
  update, not at session start, not from a hook. Its only automatic action on
  those files is reading them.
- An existing file is copied to a timestamped backup before any write.
- If the user's reply is unclear, that is a no.

## Writing good rules

The card is injected into every prompt and again after long tool output, so a
wrong, vague or bloated rule costs on every message. Every rule the mod
proposes, in `/rules:init`, `/rules:suggest` or an audit fix, meets this bar:

- **Accurate.** It says what the user does want, backed by what they said or
  corrected. A suggested rule carries its evidence (count and one example) so
  the user can check it. The model does not generalise past that evidence.
- **Clear.** One instruction per rule. No word a model could read two ways
  ("sometimes", "clean", "good"). It names the thing: a tool, a file pattern,
  a trigger.
- **Concise.** The shortest wording that keeps the meaning. No justification
  prose; a short source tag at the end is enough.
- **Checkable.** You can tell from the transcript whether it was followed.
- **Consistent.** It does not contradict or duplicate a rule already there.
- **Within budget.** The whole card stays under roughly 1,000 tokens
  (about 4,000 characters). The mod says so when a proposal would push it over.

## /rules:audit

`/rules:audit` reads the user's card and reports problems against the bar
above, as a list of findings, each with the rule number, what is wrong, and a
proposed fix. It changes nothing itself; any fix goes through Approval.

Checks:
- **Accuracy.** Rules that state something false, or cite a tool, file,
  command or path that does not exist on this machine (the mod can check
  paths and commands it finds in a rule).
- **Clarity.** Ambiguous wording, more than one instruction in a rule,
  undefined terms.
- **Relevance.** A rule about a tool or workflow the user's profile or recent
  work never touches.
- **Conflicts and duplicates.** Two rules that disagree or say the same thing.
- **Size.** The card against the token budget, and the longest rules.
- **Structure.** Numbering gaps, a malformed tag, a missing header line, a card with no numbered rules, and a mention of a rule number that does not exist.

With a yes, it also reads the newest N sessions (default 5, any project,
same consent text as `/rules:suggest`) to see which rules the user's work
actually violates or never triggers. Without a yes it reads the card only.

## /rules:help

A command that prints a fixed explanation and does nothing else: no file
reads, no model call, no writes. It says, in this order:

1. **Purpose.** The mod finds the ways you steer an LLM again and again
   ("no, don't", "why did you", "always do Y") and turns them into standing
   rules, so you stop repeating yourself.
2. **How it works.** Your rules sit in `~/.claude/rules/card.txt`. The mod puts
   them in front of the model on every message and again after long tool
   output, so they survive a long session. Plugin updates never touch that
   file.
3. **The interview.** `/rules:init` first asks what kind of work you mostly
   do with Claude, and follow-up questions if it needs them. It uses your
   answers to choose which starting rules fit you, and to judge which of your
   past corrections are lasting preferences. Then it asks whether to scan
   past sessions, and only then builds your file. Your answers are not
   stored; the rules are.
4. **Your approval.** Nothing is added, changed or removed in your rules
   without you saying yes to that exact change. Updates never touch your file.
   Every rule the mod suggests is held to the same bar: accurate, clear,
   short, checkable, consistent with the rest, and the whole card under about
   1,000 tokens.
5. **Commands.** `/rules:init` (interview, builds your file), `/rules:suggest
   [N]` (proposes rules from your N newest sessions, default 5),
   `/rules:audit` (checks your rules for accuracy, clarity and size),
   `/rules:help` (this text).
6. **What leaves your machine.** Only after you say yes, your own messages
   from the scanned sessions, whichever project they are in, go to the model
   you are using. You approve the
   exact wording of every rule before it is saved.
7. **Where things are.** The user file path, `guards.json`, the shipped default
   as a fallback, and the log folder.

The text lives in one file in the plugin so the doc and the command cannot
drift apart. If the help text names a command or path, a test checks the
command and path exist.

## Shipped default card

`card.md` in the plugin becomes 12 generic rules: ask on ambiguity, verify
APIs and dependencies, simplest change, grep when widening a range,
reproduce a bug first, tests must be able to fail, flag security work,
monitor delegated work, write long docs piece by piece, commit and push only
when asked, scan for secrets before a push, verify before claiming done.
The author's personal rules (stack, shell, browser, prose, memory naming,
version display, manual-test scripts, logging library) leave the shipped
card and stay only in the author's own `~/.claude/rules/card.txt`.

The author's current card is copied there before release, so the author's
own sessions see no change.

## Hard blocks

Today `register.ts` blocks two things by hand: browser automation outside
gsd-browser with one Chromium path, and the `fable` model alias. Both are
personal. The default install ships with both off.

**Decided (author, 2026-11-29): a settings file enables named guards.**
`~/.claude/rules/guards.json` holds `{ "enable": [...], "browserPath": "..." }`.
Two guard names exist: `no-fable` (denies the `fable` model alias) and
`browser-chromium` (denies browser tools other than gsd-browser with
`--browser-path` set to `browserPath`). `browser-chromium` without a
`browserPath` stays inactive and the mod toasts why, once. The hardcoded
Chromium path leaves `register.ts`. Deny messages stop citing rule numbers
("rules 12", "rules 14") and state the restriction itself, since the numbers
mean nothing once the card is the user's. A missing or unreadable
`guards.json` means no guards, and the mod logs which. The file is read on
`session.start` with the card. Before release, the author's own
`guards.json` is created with both guards on, so the author's install keeps
today's behaviour.

`/rules:init` may offer to write `guards.json`, asking only when the user
mentions a model or browser restriction in the interview.

## Open questions

None open. Scan scope is decided: all projects (see /rules:suggest).

## Left to the builder

- Wording of the interview and scan prompts.
- How the first-run line reaches the first prompt (the `context` array on
  `prompt.submit`, as the card already uses).
- Candidate de-duplication in `/rules:suggest` against rules already on the
  card.

## Testing

Existing tests cover the card and the two blocks; they stay. New tests: user
file present wins over shipped; user file missing falls back and flags first
run; a plugin update (shipped card replaced) leaves the user file byte-equal;
scan reads only user messages and honours N, and skips hook-injected text.
Guards: none enabled with no `guards.json`; `no-fable` denies the alias;
`browser-chromium` without `browserPath` stays off and toasts once; deny text
carries no rule numbers. Approval: no code path writes `card.txt` or
`guards.json` except through a command the user ran; session start, plugin
update and an ignored offer leave both files byte-equal. The audit's
mechanical checks (numbering gaps, budget, a cited path that does not exist)
are code and get unit tests with a deliberately bad card that must fail them.

The scan prompt, the interview, the quality of proposed rules and the
audit's judgement need a human check through a
`scripts/manual-test-rules-init.zsh` log, since the model's behaviour cannot
be unit-tested.
