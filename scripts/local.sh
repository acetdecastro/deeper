#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ ! -v K_SERVICE && ${NODE_ENV:-} != production ]] || exit 1
case ${1:-} in
  ''|test|reset) ;;
  *) echo 'Expected test, reset or no arguments' >&2; exit 1 ;;
esac
umask 077
mkdir -p .local/home
exec 9>.local/lock
flock -n 9 || { echo "Stop the existing local stack first."; exit 1; }
# Never mistake another checkout or an unrelated API for one of our services.
node --input-type=module <<'JS'
import { createServer } from 'node:net';
for (const port of [5173, 8787, 9099, 4400, 4500, 5432, 3001]) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject).listen(port, '127.0.0.1', resolve);
  });
  server.close();
}
JS
stop=stop
host=127.0.0.1
if [[ ${1:-} == test ]]; then
  node scripts/guards.mjs
  stop=test-clean
elif [[ -z ${1:-} && ${DEEPER_CLOUD_PREVIEW:-} == true ]]; then
  host=0.0.0.0
fi

for key in "${!VITE_@}"; do unset "$key"; done
export NODE_ENV=development PORT=8787
export FIREBASE_PROJECT_ID=demo-deeper VITE_FIREBASE_PROJECT_ID=demo-deeper
export VITE_FIREBASE_API_KEY=demo-api-key VITE_FIREBASE_AUTH_DOMAIN=demo-deeper.firebaseapp.com
export VITE_FIREBASE_STORAGE_BUCKET=demo-deeper.firebasestorage.app
export VITE_FIREBASE_MESSAGING_SENDER_ID=123456789012 VITE_FIREBASE_APP_ID=1:123456789012:web:demo
export VITE_USE_FIREBASE_EMULATOR=true FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
export USE_LOCAL_DATABASE=true POSTGREST_URL=http://127.0.0.1:3001
unset GOOGLE_APPLICATION_CREDENTIALS GOOGLE_CLOUD_PROJECT GCLOUD_PROJECT FIREBASE_CONFIG

pids=()
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait || true
  bash scripts/local-db/db.sh "$stop"
}
trap cleanup EXIT
trap 'exit 0' INT TERM
bash scripts/local-db/db.sh "${1:-}"
[[ ${1:-} != reset ]] || exit 0

ready() {
  for i in {1..240}; do
    kill -0 "$1" || return 1
    if curl -fs --max-time 1 "$2" >/dev/null; then return; fi
    sleep .25
  done
  echo "Timeout waiting for $2"
  return 1
}
# Keep CLI state, credentials and project selection separate from .firebaserc.
cp scripts/firebase.json .local/firebase.json
(cd .local && exec env -i PATH="$PATH" HOME="$PWD/home" CI=true NO_UPDATE_NOTIFIER=1 \
  firebase emulators:start --only auth --project demo-deeper) &
pids+=("$!")
ready "$!" http://127.0.0.1:9099/
HOME="$PWD/.local/home" node --import tsx server/index.ts &
pids+=("$!")
ready "$!" http://127.0.0.1:8787/api/world
vite --host "$host" --port 5173 --strictPort &
pids+=("$!")
ready "$!" http://127.0.0.1:5173/api/health
echo "DEEPER ready on http://localhost:5173"
if [[ ${1:-} == test ]]; then
  node scripts/e2e.mjs
else
  wait -n
fi
