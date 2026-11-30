---
description: Propose new rules from your recent sessions
argument-hint: [N]
---
You are running `/rules:suggest`. `$ARGUMENTS` is the number of recent sessions to read; use 5 when it is empty or not a number, and never more than 50. Call it N.

Rules for this whole command:
- Never change `~/.claude/rules/card.txt` without the user's yes to that exact change.
- Ask about each candidate rule as its own yes/no question and wait. "Yes to all" does not count; ask again per rule.
- If a reply is unclear, treat it as a no and ask again.
- Before the write, show the full card (or a diff against the file on disk), get a second yes, and make a backup first (`card.txt.bak-<YYYYmmdd-HHMMSS>` beside it).

Steps, in order:
1. First read `~/.claude/rules/card.txt`. If it does not exist, say so, suggest `/rules:init` instead, and stop: ask nothing else and read no sessions.
2. Ask exactly: "Scan your N most recent sessions, from any project, for rules you keep correcting? Your messages in them go to the model you are using now." (with the number filled in). Stop on anything but a clear yes.
3. Call the `mcp__rules__recent_user_messages` tool with `count: N` (the engine may ask the user to allow it). Look in the user's messages for corrections and repeated instructions ("no, don't", "why did you", "stop doing X", "always Y"). Keep only lasting preferences; drop corrections that belonged to one task. Skip any a rule on the user's card already covers.
4. For each candidate, ask one yes/no question showing the exact rule wording, how many times the user corrected it, and one example in their own words. A rule must be accurate, clear (one instruction, no word that reads two ways), concise, checkable, and consistent with the rest of the card, and the whole card must stay under about 4,000 characters.
5. Append accepted rules to `~/.claude/rules/card.txt` as the next numbers. Show the full card, ask for a second yes, back up the file, then write it. Then tell the user the new card applies from their next session, or right after `/reload-plugins`, not from the next message.
