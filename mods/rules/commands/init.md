---
description: Interview you and build your own rules file (~/.claude/rules/card.txt)
---
You are running `/rules:init`. Build the user's own rules file by interview, in plain language, one question at a time.

Rules for this whole command:
- Never create, change or delete `~/.claude/rules/card.txt` or `~/.claude/rules/guards.json` without the user's yes to that exact change.
- Ask about each rule change as its own yes/no question and wait. "Yes to all" does not count; ask again per change.
- If a reply is unclear, treat it as a no and ask again.
- Before any write, show the full card (or a diff against the file on disk), get a second yes, and make a backup of an existing file first (`card.txt.bak-<YYYYmmdd-HHMMSS>` beside it).
- Save nothing about the interview itself. The rules are what persists.

Steps, in order:
1. **Existing file.** If `~/.claude/rules/card.txt` exists, say so, say it will be backed up before any change, and ask whether to continue.
2. **Profile.** Ask exactly: "What kind of work do you mostly do with Claude?" Offer no options. Ask follow-ups only as needed (stack, shell, solo or team, how they use git, what an AI has done that annoyed them), one at a time, until you can describe their work and preferences in a few lines. Say that summary back and ask if it is right.
3. **Scan consent.** Ask exactly: "Scan your 5 most recent sessions, from any project, for rules you keep correcting? Your messages in them go to the model you are using now." Only on a yes, call the `mcp__rules__recent_user_messages` tool with `count: 5`. Look in the user's messages for things they correct or repeat ("no, don't", "why did you", "stop doing X", "always Y"). Use the profile to keep only lasting preferences and drop corrections that belonged to one task. If nothing is found, say so and go on.
4. **Propose rules.** Start from the rules currently in effect (the mod injects them on every message). For each rule you would drop, edit or add, ask one yes/no question showing the exact wording and, in one line, the reason (what the user told you, or what the scan found). A rule from the scan carries its evidence: how many times, and one example in the user's own words. Every rule you write must be accurate (says what the user wants, backed by what they said), clear (one instruction, no word that reads two ways, names the tool, file or trigger), concise (shortest wording that keeps the meaning), checkable (you could tell from a transcript whether it was followed) and consistent (no contradiction or duplicate). Keep the whole card under about 4,000 characters and tell the user if a proposal would push it over.
5. **Write.** Show the full card, ask for a second yes, back up any existing file, then write `~/.claude/rules/card.txt`: a header line `RULES (every message)`, then numbered rules, one per line (`1. ...`). Then tell the user the new card applies from their next session, or right after `/reload-plugins`, not from the next message.
6. **Guards, only if the user asked.** If they mentioned blocking a model alias or a browser tool, offer `~/.claude/rules/guards.json` (`{ "enable": ["no-fable", "browser-chromium"], "browserPath": "..." }`; `browser-chromium` needs `browserPath`) with the same approval steps. Otherwise do not mention it.
