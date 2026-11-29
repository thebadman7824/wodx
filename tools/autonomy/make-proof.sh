#!/usr/bin/env bash
# Writes the proof bundle for one repository job of the autonomy build and verifies it (B8191).
# Usage: tools/autonomy/make-proof.sh <id> <started ISO> <plan> <tier> "<test files in tools/harness>" "<output paths>" "<input paths>"
# It runs the named tests and the merge rules, keeps both logs under proofs/<yyyy-mm>/logs/<id>/, and fills every
# hash itself, so a bundle never carries a hash or a count typed by hand.
set -euo pipefail
cd "$(dirname "$0")/../.."
id=$1 started=$2 plan=$3 tier=$4 tests=$5 outs=$6 ins=${7:-}
# "branch" as the start: the time this branch was created, read from git's own reflog, so no start time is typed by hand
if [ "$started" = branch ]; then
  b=$(git rev-parse --abbrev-ref HEAD)
  started=$(git reflog show --date=unix "refs/heads/$b" | tail -1 | sed -E 's/.*@\{([0-9]+)\}.*/\1/' | xargs -I{} date -u -d @{} +%Y-%m-%dT%H:%M:%SZ)
fi
month=$(date -u +%Y-%m); L=proofs/$month/logs/$id; mkdir -p "$L"
( cd tools/harness && node --test $tests ) > "$L/tests.raw" 2>&1 && tx=0 || tx=$?
grep -E '^ℹ (tests|pass|fail) ' "$L/tests.raw" > "$L/tests.log" || true
rm -f "$L/tests.raw"
# B8204: read the wodx/books and wodx/gates results from GitHub, as CI does
GITHUB_REPOSITORY=thebadman7824/wodx GITHUB_TOKEN="$(gh auth token)" node tools/release/merge-rules.mjs --base origin/main > "$L/merge-rules.log" 2>&1 && mx=0 || mx=$?
ended=$(date -u +%Y-%m-%dT%H:%M:%SZ)
H() { node tools/autonomy/proof.mjs hash "$1" | cut -d' ' -f1; }
list() { local first=1; for p in $1; do [ $first = 1 ] || printf ','; first=0; printf '{"path":"%s","sha256":"%s"}' "$p" "$(H "$p")"; done; }
pass=$(sed -n 's/^ℹ pass //p' "$L/tests.log"); total=$(sed -n 's/^ℹ tests //p' "$L/tests.log")
result=pass; [ "$tx" = 0 ] && [ "$mx" = 0 ] || result=fail
cat > "proofs/$month/$id.json" <<EOF
{
 "schema": 1, "id": "$id", "class": "repo-change", "tier": "$tier", "plan": "$plan",
 "pc": "Main PC (DESKTOP-MRKCMRG)", "started": "$started", "ended": "$ended", "result": "$result",
 "commit": "$(git rev-parse --short HEAD)", "base": "$(git merge-base origin/main HEAD | cut -c1-12)",
 "inputs": [$(list "$ins")],
 "outputs": [$(list "$outs")],
 "checks": [
  {"name": "tests", "command": "node --test $tests (in tools/harness)", "exit": $tx, "log": "$L/tests.log", "logSha256": "$(H "$L/tests.log")"},
  {"name": "merge-rules", "command": "node tools/release/merge-rules.mjs --base origin/main", "exit": $mx, "log": "$L/merge-rules.log", "logSha256": "$(H "$L/merge-rules.log")"}
 ],
 "pagesOpened": [],
 "claims": [
  {"text": "$pass of $total tests pass", "label": "verified", "source": "$L/tests.log"},
  {"text": "merge rules exit $mx on $(git rev-parse --short HEAD)", "label": "verified", "source": "$L/merge-rules.log"}
 ],
 "report": "Tests: $pass of $total pass [V] tests.log\nMerge rules exit $mx [V] merge-rules.log"
}
EOF
node tools/autonomy/proof.mjs verify "proofs/$month/$id.json" --again
