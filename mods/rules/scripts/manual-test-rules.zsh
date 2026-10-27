#!/bin/zsh
# L5: does the rules-coverage toast reach the person? Only a person can see it.
# Starts an interactive session with the mod loaded in a scratch repo holding a
# planted bug, you run /code-review low there, then answer y/n.
set -eu

REPO=${0:A:h:h:h:h}
MOD=$REPO/mods/rules
STAMP=$(date +%Y%m%d-%H%M%S)
LOG=$REPO/logs/manual-test-rules-$STAMP.log
mkdir -p $REPO/logs
RESULT=FAIL
trap 'print -r -- "RESULT: $RESULT" | tee -a $LOG' EXIT

log() { print -r -- "[$(date +%H:%M:%S)] $*" | tee -a $LOG }

SCRATCH=$(mktemp -d)
log "scratch repo: $SCRATCH"
cd $SCRATCH
git init -q
print 'export function add(a: number, b: number) {\n  return a + b\n}' > m.ts
git add m.ts
git -c user.name=t -c user.email=t@t commit -qm init
print 'export function add(a: number, b: number) {\n  return a - b\n}' > m.ts
\rm -f $MOD/coverage.jsonl
log "cleared $MOD/coverage.jsonl"

log "starting claude --plugin-dir $MOD"
print ''
print 'In the session that opens: type  /code-review low  and wait for it to finish.'
print 'Watch for a toast starting "rules: loop". Then type /exit.'
print ''
set +e
claude --plugin-dir $MOD
code=$?
set -e
log "claude exit code: $code"

log "coverage.jsonl after the run:"
if [[ -f $MOD/coverage.jsonl ]]; then
  cat $MOD/coverage.jsonl | tee -a $LOG
else
  log "(no coverage.jsonl written)"
fi

read -r "answer?Did a toast starting 'rules: loop' appear during /code-review? [y/n] "
log "answer: $answer"
[[ $answer == y ]] && RESULT=PASS
