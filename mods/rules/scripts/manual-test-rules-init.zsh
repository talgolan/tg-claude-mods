#!/bin/zsh
# Plan task 8: a person checks the first-run offer and the four commands as a fresh user.
# Moves ~/.claude/rules aside for the run and puts it back on exit, whatever happens.
set -eu

REPO=${0:A:h:h:h:h}
MOD=$REPO/mods/rules
RULES=$HOME/.claude/rules
ASIDE=$HOME/.claude/rules.testbak
STAMP=$(date +%Y%m%d-%H%M%S)
LOG=$REPO/logs/manual-test-rules-init-$STAMP.log
mkdir -p $REPO/logs
RESULT=FAIL
MOVED=0

log() { print -r -- "[$(date +%H:%M:%S)] $*" | tee -a $LOG }

restore() {
  if (( MOVED )); then
    # Keep what the test run made, next to the restored folder, so the log can be checked.
    [[ -e $RULES ]] && \mv $RULES $RULES.testrun-$STAMP && log "test-run files kept in $RULES.testrun-$STAMP"
    [[ -e $ASIDE ]] && \mv $ASIDE $RULES && log "restored $RULES"
  fi
  return 0
}
trap 'restore; print -r -- "RESULT: $RESULT" | tee -a $LOG' EXIT

ok=1
ask() {
  local ans
  read "ans?$1 [y/n] "
  log "Q: $1 -> $ans"
  [[ $ans == y ]] || ok=0
}
check_if() {
  # check_if "what" <command...>: the command runs inside an if, so a failure is logged, not fatal under set -e
  local what=$1
  shift
  if "$@"; then log "CHECK ok: $what"; else log "CHECK FAILED: $what"; ok=0; fi
}
run_claude() {
  log "starting claude --plugin-dir $MOD ($1)"
  set +e
  claude --plugin-dir $MOD
  local code=$?
  set -e
  log "claude exit code: $code"
}

if [[ -e $RULES ]]; then
  print "This moves $RULES to $ASIDE for the run, so you test as a fresh user."
  print "Everything is put back when the script ends."
  read "go?Go ahead? [y/n] "
  log "Q: move $RULES aside -> $go"
  [[ $go == y ]] || exit 1
  \mv $RULES $ASIDE
  MOVED=1
  log "moved $RULES to $ASIDE"
fi

# Run A: first-run offer, /rules:help, an interview that is declined.
print ''
print 'RUN A. In the session that opens:'
print '  1. Send any message (say: hi). Look for a toast about /rules:init and a one-sentence mention in the reply.'
print '  2. Send another message. The mention must NOT come again.'
print '  3. Type /rules:help and read it.'
print '  4. Type /rules:init. Answer the work question, answer n to the scan, and say no to writing the file.'
print '  5. Type /exit.'
run_claude A
ask "Did the offer appear once, and not again on the second message?"
ask "Did /rules:help print seven items and mention /rules:init?"
ask "Did /rules:init ask what work you do first, and the scan question second?"
check_if "no card.md exists after declining the write" test ! -e $RULES/card.md

# Run B: accept the interview, then run it again over the existing file.
print ''
print 'RUN B. In the session that opens:'
print '  1. Type /rules:init. Answer the questions, n to the scan, and yes to the card when it is shown whole.'
print '  2. Type /rules:init again. It must say the file exists and will be backed up. Accept a change, yes to the card.'
print '  3. Type /exit.'
run_claude B
check_if "card.md was created" test -f $RULES/card.md
check_if "card.md starts with a header line" grep -q '^RULES' $RULES/card.md
check_if "card.md has a numbered rule" grep -q '^1\. ' $RULES/card.md
bak=( $RULES/card.md.bak-*(N) )
check_if "a timestamped backup exists after the second write" test ${#bak} -ge 1
ask "At no point did the model change your file without a per-change yes first?"

# Run C: suggest, then audit with a rule that cites a path that does not exist.
print '99. Run /nope/x.sh before pushing.' >> $RULES/card.md
log "appended a rule citing /nope/x.sh to $RULES/card.md for the audit check"
print ''
print 'RUN C. In the session that opens:'
print '  1. Type /rules:suggest 2. Read the consent question, then answer n.'
print '  2. Type /rules:audit. It should flag the /nope/x.sh rule. Decline every fix.'
print '  3. Type /exit.'
run_claude C
ask "Did /rules:suggest 2 name 'any project' in its consent question?"
ask "Did /rules:audit flag the /nope/x.sh rule?"
check_if "card.md still holds the rule 99 line (no fix was applied)" grep -q '^99\. Run /nope/x.sh' $RULES/card.md

(( ok )) && RESULT=PASS
exit $(( ok ? 0 : 1 ))
