#!/usr/bin/env bash
# Org-specific leak grep over tracked files. Called by .github/workflows/leak-guard.yml
# and by .gvt-agent.json commands.validate, so the rules live in one place and a
# violation fails the local gate, not only CI.
#
# Exit codes:
#   0  every listed file was read and none matched;
#   1  a file matched (the matching lines are printed);
#   2  any other error, with an error line: git cannot read the repository,
#      git lists no file to scan, or grep cannot read a listed file.
# Run it with Git Bash or a Linux bash. On Windows, `bash` started from
# PowerShell can be WSL's, whose git cannot read a worktree: that is an exit 2.
set -euo pipefail

fail() {
  echo "::error::leak guard: $*" >&2
  exit 2
}

top=$(git rev-parse --show-toplevel) || fail "git cannot read the repository from $(pwd)"
cd "$top" || fail "cannot change to the repository root $top"

# Always blocked, everywhere: local filesystem paths and usernames
# are never legitimate in a committed file. The pattern also blocks
# private organization and project names.
always='C:/repos/|C:/Users/|fninoles|genvid-holdings|burbank'
# Exclude the files that define the patterns above, which would self-match, and the
# private-name scan of the CLI code, which lists the names it refuses.
guard=(':!.github/workflows/leak-guard.yml' ':!.github/scripts/leak-guard.sh' ':!.github/scripts/private-names.mjs')

list=$(mktemp) || fail "cannot create a temporary file"
trap 'rm -f "$list"' EXIT
git ls-files -z -- "${guard[@]}" >"$list" || fail "git ls-files failed"
[ -s "$list" ] || fail "git ls-files listed no file to scan"

# xargs can split the list into several grep runs, and its own exit code merges
# theirs: 123 means only that some run exited 1 to 125, which for a bare grep is
# "no match" as well as "could not read a file". So each run goes through a small
# wrapper that maps grep's code: a match exits 1, no match exits 0, and anything
# else exits 255, which makes xargs stop at once and exit 124. xargs then exits
# 0 when no run matched, 123 when a run matched and none failed, and any other
# code on an error. -H keeps the file name on a run that gets one file.
batch='grep -nHE -e "$1" -- "${@:2}"; s=$?
case $s in 0) exit 1 ;; 1) exit 0 ;; *) exit 255 ;; esac'
set +e
xargs -0 bash -c "$batch" leak-guard-batch "$always" <"$list"
rc=$?
set -e

case $rc in
  0)
    echo "no leak patterns found"
    ;;
  123)
    echo "::error::leak pattern found (local path, username or private name — blocked everywhere)"
    exit 1
    ;;
  *)
    fail "grep could not read every listed file (xargs exit $rc); see the grep message above"
    ;;
esac
