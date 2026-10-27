# tg-claude-mods

Claude Code mods by Tal Golan, one per folder under `mods/`. The repository
root is a plugin marketplace (`.claude-plugin/marketplace.json`) listing every
mod that is ready to install.

## Layout

```
.claude-plugin/marketplace.json   marketplace: one entry per finished mod
mods/<name>/
  .claude-plugin/plugin.json      the mod's manifest
  hooks/hooks.json                { "modules": ["./register.ts"] }
  hooks/register.ts               the hooks module
  types/index.d.ts                $.state contract, if the mod keeps state
  tests/                          *.test.ts, run by `claude plugin test`
  docs/specs/                     design docs for the mod
```

## Mods

| Mod | Status |
|---|---|
| `rules` | spec approved (`mods/rules/docs/specs/`), card in `mods/rules/card.md`, no code yet |

## Developing a mod

Read `docs/building-mods.md` first: what the mod API really does here,
validator rules, guard and state patterns, probing and testing.


Run it from its folder for one session:

```
claude --plugin-dir mods/<name>
```

Check it:

```
claude plugin validate mods/<name>
claude plugin test mods/<name>
```

## Installing

A mod is listed in the marketplace once it works. Then:

```
/plugin install <name> --marketplace talgolan/tg-claude-mods
```

The repository is private: installing needs access to it on GitHub.
