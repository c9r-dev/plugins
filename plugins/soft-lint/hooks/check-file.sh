#!/bin/bash
# Each file uses its own repo's rules and gets its own entry in the run log.
set -u
plugin=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

file=$1
original=$2
[ -f "$file" ] || exit 0
dir=$(dirname "$file")
root=$(cd "$dir" && git rev-parse --show-toplevel 2>/dev/null) || exit 0
rules=$root/.soft-lint.json
[ -f "$rules" ] || exit 0

cd "$root" || exit 0
# Only tracked files and unignored new files may contribute code to a classifier request.
IFS= read -r -d '' path < <(git --literal-pathspecs ls-files -z --cached --others --exclude-standard -- "$file") || exit 0

if [ "$original" != "$file" ] && IFS= read -r -d '' source < <(git --literal-pathspecs ls-files -z -- "$original"); then
  # A move leaves the original in the index. Read it on stdin so the diff names the destination.
  diff=$(git show ":$source" | git diff --no-index -W -- - "$path")
elif git --literal-pathspecs ls-files --error-unmatch -- "$path" > /dev/null 2>&1; then
  diff=$(git --literal-pathspecs diff -W -- "$path")
else
  # --no-index exits 1 when the files differ, which they always do here.
  diff=$(git diff --no-index -W -- /dev/null "$path")
fi
[ -n "$diff" ] || exit 0

# The npm package ships the compiled CLI. A checkout runs the source directly, even if a previous build exists.
cli=$plugin/cli.ts
if [ ! -f "$cli" ]; then
  cli=$plugin/dist/cli.js
fi
report=$(printf '%s\n' "$diff" | node "$cli" --json "$rules")
status=$?
printf '%s' "$report" | node "$plugin/hooks/respond.ts" "$root" "$path" "$status"
exit 0
