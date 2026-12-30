#!/bin/sh
# All tests at the same time, about 2 minutes. Needs Node 18+ and Python 3.9+, no packages.
cd "$(dirname "$0")/.." || exit 1
node tests/test_solver.js & solver=$!
node tests/test_dialog.js & dialog=$!
python3 ekos/test_nf_schedule.py & schedule=$!
failed=0
for t in $solver $dialog $schedule; do wait "$t" || failed=1; done
exit $failed
