# tg-claude-mods

Claude Code mods by Tal Golan, one per folder under `mods/`. The repository
root is a plugin marketplace (`.claude-plugin/marketplace.json`) listing every
mod that is ready to install. Licensed MIT.

## Mods

| Mod | Version | What it does |
|---|---|---|
| `rules` | 0.3.0 | Keeps your own standing rules in front of the model on every message, helps you write them from the corrections you keep making, and never changes them without your yes. |

### rules

Claude forgets rules that nothing triggers. `rules` does not wait for a
trigger, and the rules are yours: the mod ships a short default set, you build
your own by interview, and a plugin update never touches your file.

- **Your rules, in a file you own.** `~/.claude/rules/card.txt`: a header
  line, then one numbered rule per line (`1. Ask first.`), with an optional
  trailing `[source]` tag that is stripped before injection. The name ends in
  `.txt` on purpose: Claude Code loads every `.md` under `~/.claude/rules/` by
  itself, which would put the card in context twice. Until the file exists, the
  12 general rules in `mods/rules/card.md` apply.
- **Where the card goes.** Into every user message as hidden context, into a
  spawned subagent's prompt, and again in a long autonomous run once 40,000
  characters of tool results have come in since the loop's last card.
- **First run.** With no card file, the mod tells you once to run
  `/rules:init`. A card file that exists but cannot be read, or has no numbered
  rules, injects nothing and says so on the status line. It never falls back
  to the defaults silently.
- **Commands.**
  - `/rules:init`: asks what work you mostly do, optionally scans your recent
    sessions for corrections, then builds your card.
  - `/rules:suggest [N]`: proposes rules from your N newest sessions (default
    5), from every project, only after you say yes.
  - `/rules:audit`: checks the card for numbering, duplicates, paths that do
    not exist, clarity, relevance and size.
  - `/rules:help`: explains the mod.
- **Approval.** No rule in your card is added, changed or removed without your
  yes to that exact change. Each change is asked on its own, the whole card is
  shown before the write, and an existing file is copied to
  `card.txt.bak-<stamp>` first. The scan tool makes Claude Code ask you before
  it reads your sessions. A new card applies from your next session, or right
  after `/reload-plugins`.
- **Optional hard blocks.** Off by default. `~/.claude/rules/guards.json`:
  `{ "enable": ["no-fable", "browser-chromium"], "browserPath": "/path/to/Chromium" }`.
  `no-fable` denies spawning a subagent with `model: fable`.
  `browser-chromium` denies `playwright`, `puppeteer` and `chrome-devtools`
  (also through `bunx` or `npx`), and `gsd-browser` unless the same command
  passes `--browser-path <browserPath>`.
- **Coverage log.** `~/.claude/rules/coverage.jsonl` records each card
  injection and each turn, newest 2,000 lines. A toast appears when a loop ends
  without ever having seen the card.

**What leaves your machine.** Only after you agree to a scan: your own typed
messages from your recent sessions, from every project, go to the model you
are using. Tool results, hook-injected text and skill bodies are filtered out
before that.

Design: `mods/rules/docs/specs/2026-11-29-user-rules-design.md` (current);
the first design, `2026-10-27-rules-mod-design.md`, is history.

## Installing

The repository is private, so Claude Code needs git credentials for GitHub on
your machine. It has no token of its own and cannot prompt for one. Either of
these works:

- an SSH key loaded in `ssh-agent`, or
- `gh auth login` followed by `gh auth setup-git`.

Add the marketplace, then install the mod. In a session:

```
/plugin marketplace add talgolan/tg-claude-mods
/plugin install rules@tg-claude-mods
```

Or from a shell:

```
claude plugin marketplace add talgolan/tg-claude-mods
claude plugin install rules@tg-claude-mods
```

The default scope is `user`, so the mod applies to every project. Add
`--scope project` to the shell form to limit it to one repo. Run
`/reload-plugins` (or restart Claude Code) and the card appears on your next
message.

If `tg-claude-mods` is already added from a local folder (the author's setup),
the GitHub add fails with "its source doesn't match its extraKnownMarketplaces
entry". Remove the folder entry first, then add from GitHub:

```
claude plugin marketplace remove tg-claude-mods
claude plugin marketplace add talgolan/tg-claude-mods
```

### Updating

Claude Code decides a plugin changed by its `version` in
`mods/<name>/.claude-plugin/plugin.json`. A new commit with the same version
is not delivered, so every change to a mod bumps that number.

Auto-update is off by default for marketplaces that are not Anthropic's. To
pick up a release by hand:

```
claude plugin marketplace update tg-claude-mods
claude plugin update rules@tg-claude-mods
```

Then `/reload-plugins`. To turn auto-update on, open `/plugin`, go to
Marketplaces, pick `tg-claude-mods`, and choose Enable auto-update. On a
private repo it only works while your git credential can answer without a
prompt.

## Developing a mod

Read `docs/building-mods.md` first: what the mod API really does on this
machine, validator rules, guard and state patterns, probing and testing.

Run a mod from its folder for one session:

```
claude --plugin-dir mods/<name>
```

Check it before every commit:

```
claude plugin validate mods/<name> --profile directory
tsc -p mods/<name>
claude plugin test mods/<name>
```

The `rules` mod also has checks that read its markdown files, which a plugin
test module cannot import: `bun test mods/rules/checks`.

A marketplace added by folder path (`claude plugin marketplace add <path>`) is
read in place, so edits show after `/reload-plugins` with no version bump.
That is how the author runs `rules`.

### Releasing

1. Bump `version` in `mods/<name>/.claude-plugin/plugin.json`. Set it there
   only, not in `marketplace.json`; `plugin.json` wins if both are set.
2. Run the three checks above.
3. Merge to `main`.
4. Tag the merge commit `<name>-v<version>` (for example `rules-v0.3.0`) and
   push the tag. Claude Code does not read the tag; it records which commit
   shipped which version. This repo makes tags only, not GitHub Releases.

### Layout

```
.claude-plugin/marketplace.json   marketplace: one entry per finished mod
LICENSE                           MIT
docs/building-mods.md             what the mod API does here
mods/<name>/
  .claude-plugin/plugin.json      manifest: name, version, author, license
  .claude-plugin/icon.png         listing icon
  hooks/hooks.json                { "modules": ["./register.ts"] }
  hooks/register.ts               the hooks module
  commands/*.md                    slash commands, typed as /<mod>:<file>
  types/index.d.ts                $.state contract, if the mod keeps state
  tests/                          *.test.ts, run by `claude plugin test`
  checks/                         bun-only checks (read files a test module cannot import)
  scripts/                        manual test script for live checks
  docs/specs/, docs/plans/        design and implementation plan
```
