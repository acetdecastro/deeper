#!/usr/bin/env bash
# Run from anywhere. Both paths must be new and outside the checkout.
set -eu
cd "$(dirname "$0")"
t=../../../node_modules/.bin/tsx
d=${1:?Supply an absolute scratch directory}
out=${2:?Supply an absolute report directory}
[[ "$d" == /* && "$out" == /* && ! -e "$out" ]]
mkdir "$d"
"$t" calibration.ts "$d/pilot" pilot
for mode in original final tuned; do
  prefix=$mode
  if [[ $mode == original ]]; then prefix=base; fi
  for i in 0 1 2; do
    "$t" calibration.ts "$d/$prefix$i" "$mode" "$i" 3 &
    workers[$i]=$!
  done
  for pid in "${workers[@]}"; do wait "$pid"; done
done
"$t" agency.ts "$d/agency"
"$t" returns.ts "$d/return"
"$t" validate.ts "$d/audit"
"$t" capacity.ts "$d/load"
python3 publish53.py "$d" "$out"
