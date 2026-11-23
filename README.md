# tg-claude-mods

Claude Code mods by Tal Golan, one per folder under `mods/`. The repository
root is a plugin marketplace (`.claude-plugin/marketplace.json`) listing every
mod that is ready to install. Licensed MIT.

## Mods

| Mod | Version | What it does |
|---|---|---|
| `rules` | 0.1.2 | Puts a card of standing rules in front of the model all the time, and blocks two things outright: browser automation and the `fable` model alias. |

### rules

Claude forgets rules that nothing triggers. `rules` does not wait for a
trigger.

- **Card on every user message.** `mods/rules/card.md` is injected as hidden
  context on each prompt. The user never sees it, the model always does.
- **Card for subagents.** A spawned subagent gets the card prepended to its
  prompt, because it does not inherit the parent's context.
- **Card in long autonomous runs.** When no user message arrives, the card is
  injected again once 40,000 characters of tool results have come in since the
  loop's last card.
- **Hard blocks.** A Bash command that runs `gsd-browser`, `playwright`,
  `puppeteer` or `chrome-devtools` (also through `bunx` or `npx`) is denied
  before it runs, and so is spawning a subagent with `model: fable`. These two
  are fixed in `mods/rules/hooks/register.ts`. One exception: `gsd-browser` is
  allowed when the same command passes
  `--browser-path /Applications/Chromium.app/Contents/MacOS/Chromium` (exact
  path, on every call). Google Chrome stays out: an admin policy disables its
  remote debugging.
- **Loud failure.** If `card.md` cannot be read, the mod shows a toast and a
  status line, and injects nothing. The hard blocks keep working.
- **Coverage log.** `mods/rules/coverage.jsonl` records each card injection and
  each turn, newest 2,000 lines. A toast appears when a loop ends without ever
  having seen the card.

**The card is Tal's own rules.** It holds 29 rules about shell habits, the
preferred stack, testing, and how to report work, and the bracketed tags after
each rule point at Tal's memory records. The tags are stripped before
injection. If you install this mod you get those rules. To use your own, fork
the repo and rewrite `mods/rules/card.md` (one rule per line, optional trailing
`[source]` tag), and change the two blocks in `register.ts` if you do not want
them.

Design: `mods/rules/docs/specs/2026-10-27-rules-mod-design.md`.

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

A marketplace added by folder path (`claude plugin marketplace add <path>`) is
read in place, so edits show after `/reload-plugins` with no version bump.
That is how the author runs `rules`.

### Releasing

1. Bump `version` in `mods/<name>/.claude-plugin/plugin.json`. Set it there
   only, not in `marketplace.json`; `plugin.json` wins if both are set.
2. Run the three checks above.
3. Merge to `main`.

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
  types/index.d.ts                $.state contract, if the mod keeps state
  tests/                          *.test.ts, run by `claude plugin test`
  scripts/                        manual test script for live checks
  docs/specs/, docs/plans/        design and implementation plan
```
