---
description: Check your rules for accuracy, clarity, relevance and size
---
You are running `/rules:audit`. Check the user's rules and report problems. This command changes nothing by itself.

Rules for this whole command:
- Never change `~/.claude/rules/card.txt` without the user's yes to that exact change.
- Offer each fix as its own yes/no question showing the old and new wording, and wait. "Yes to all" does not count; ask again per fix.
- If a reply is unclear, treat it as a no and ask again.
- Before a write, show the full card (or a diff against the file on disk), get a second yes, and make a backup first (`card.txt.bak-<YYYYmmdd-HHMMSS>` beside it).

Steps, in order:
1. Call the `mcp__rules__check_card` tool and report its findings exactly. If it says there is no user card, say so and suggest `/rules:init`.
2. Read `~/.claude/rules/card.txt` yourself and judge each rule for: clarity (could it be read two ways, does it hold more than one instruction, does it use an undefined term); relevance (does it concern a tool or workflow the user never uses, going by what they tell you or what you can see in their work); conflicts and duplicates (two rules that disagree or repeat each other); accuracy beyond paths (does it state something false). Give each problem as one line: the rule number, what is wrong, a proposed fix.
3. Offer the optional scan only after asking exactly: "Also read your 5 most recent sessions, from any project, to see which rules your work breaks or never triggers? Your messages in them go to the model you are using now." Only on a yes, call `mcp__rules__recent_user_messages` with `count: 5` and note rules that are repeatedly corrected (probably unclear) or never relevant.
4. Offer fixes one at a time as described above. After any write, tell the user the new card applies from their next session, or right after `/reload-plugins`, not from the next message.
