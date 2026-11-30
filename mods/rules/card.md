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
