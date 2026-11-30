---
description: What the rules mod is for and how it works
---
Print the text between the lines below exactly as written, then stop. Make no tool calls, read no files, ask no questions.

---

**The rules mod**

1. **Purpose.** The mod finds the ways you steer an LLM again and again ("no, don't", "why did you", "always do Y") and turns them into standing rules, so you stop repeating yourself.
2. **How it works.** Your rules sit in `~/.claude/rules/card.txt`. The mod puts them in front of the model on every message and again after long tool output, so they survive a long session. Plugin updates never touch that file. Until you have a file of your own, a short set of general rules applies.
3. **The interview.** `/rules:init` first asks what kind of work you mostly do with Claude, and follow-up questions if it needs them. It uses your answers to choose which starting rules fit you, and to judge which of your past corrections are lasting preferences. Then it asks whether to scan past sessions, and only then builds your file. Your answers are not stored; the rules are.
4. **Your approval.** Nothing is added, changed or removed in your rules without you saying yes to that exact change. Updates never touch your file. Every rule the mod suggests is held to the same bar: accurate, clear, short, checkable, consistent with the rest, and the whole card under about 1,000 tokens.
5. **Commands.** `/rules:init` (interview, builds your file), `/rules:suggest [N]` (proposes rules from your N newest sessions, default 5), `/rules:audit` (checks your rules for accuracy, clarity and size), `/rules:help` (this text).
6. **What leaves your machine.** Only after you say yes, your own messages from the scanned sessions, whichever project they are in, go to the model you are using. You approve the exact wording of every rule before it is saved.
7. **Where things are.** Your rules: `~/.claude/rules/card.txt`. Optional blocks (`no-fable`, `browser-chromium`): `~/.claude/rules/guards.json`. The coverage log: `~/.claude/rules/coverage.jsonl`. Until you have your own file, the default rules in the plugin's `card.md` apply.

---
