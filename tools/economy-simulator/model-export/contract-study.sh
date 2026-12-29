#!/usr/bin/env bash
# No installation or network access. Use a fresh, absolute output path.
set -euo pipefail
cd "$(dirname "$0")"
out=${1:?supply a fresh absolute directory outside the checkout}
[[ "$out" = /* ]]
mkdir "$out"
t=../../../node_modules/.bin/tsx
"$t" --test checks.ts pacing-checks.ts launch-checks.ts final-checks.ts contract-checks.ts > "$out/sim.log"
"$t" verify-contract.ts > "$out/parity-final.log"
"$t" intro-study.ts "$out/intro"
"$t" cohort.ts "$out/visits"
"$t" sync-study.ts "$out/recovery"
python3 summarize.py "$out"
