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

## First run and /rules:init

**First run.** When the user file is missing, the mod injects the shipped
card as today and adds one line to the first prompt's context telling the
model to offer the interview. A toast points at `/rules:init`. The mod cannot
hold a conversation itself, so the interview is the model following written
instructions.

**Interview.** The model asks, one question at a time: the user's stack and
shell, how they use git, what an agent has done that annoyed them, and
whether they want hard rules on testing, security or delegation. It starts
from the shipped generic rules and lets the user drop, edit or add. Before
writing, it shows the full card and asks for a yes.

**Declining.** If the user declines, `/rules:init` writes the shipped default
into the user file. That ends the first-run prompt, and the user can edit the
file later.

**An existing file.** `/rules:init` on a user file that exists asks first and
copies the old file to `card.md.bak` before writing.

**Past sessions.** Near the start the interview asks: "Scan your 5 most recent
sessions for rules you keep correcting? Their text goes to the model you are
using now." A no skips the scan. A yes runs the same pass as `/rules:suggest`
and feeds its candidates into the interview.

## /rules:suggest

`/rules:suggest [N]` reads the N most recent sessions (default 5), looks for
the user's own corrections and repeated instructions ("no, don't", "why did
you", "stop doing X", "always Y"), and proposes candidate rules. The user
accepts or rejects each. Accepted rules are appended to the user file as the
next numbers. Nothing is written without the yes.

**How the scan works.**
- Session files are listed from `~/.claude/projects/` with `$.fs.list` and
  ordered by modification time.
- The mod reads user messages only, in chunks (a read is capped at 4 MiB), and
  drops tool results, which hold most of the bytes and most of the secrets.
- A cheap model (`$.model.complete`) reads batches and returns recurring
  corrections with a count and one example each. The count and example show
  the user why a rule was proposed.
- Output cap: the newest N sessions, and a ceiling on characters sent per
  scan, so one huge session cannot dominate.

**Privacy.** Transcripts can hold secrets and internal names. The scan sends
only the user's own messages, only after a yes, and says so before it starts.
This part needs security review before release.
