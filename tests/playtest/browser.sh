#!/usr/bin/env bash
# Only run as a child of verify.sh stack, from the repository root.
set -euo pipefail
[[ ! -v K_SERVICE && ${NODE_ENV:-} != production ]]
[[ ${PLAYTEST_DB_CONTAINER:-} =~ ^deeper-admission-[a-f0-9]{20}-db$ ]]
node --input-type=module <<'JS'
import {createServer} from 'node:net';
for (const port of [5173,8787]) {
  const server=createServer();
  await new Promise((ok,error)=>server.once('error',error).listen(port,'127.0.0.1',ok));
  server.close();
}
JS
for key in "${!VITE_@}"; do unset "$key"; done
export NODE_ENV=development PORT=8787
export FIREBASE_PROJECT_ID=demo-deeper VITE_FIREBASE_PROJECT_ID=demo-deeper
export VITE_FIREBASE_API_KEY=demo-api-key VITE_FIREBASE_AUTH_DOMAIN=demo-deeper.firebaseapp.com
export VITE_FIREBASE_STORAGE_BUCKET=demo-deeper.firebasestorage.app
export VITE_FIREBASE_MESSAGING_SENDER_ID=123456789012 VITE_FIREBASE_APP_ID=1:123456789012:web:demo
export VITE_USE_FIREBASE_EMULATOR=true FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
export USE_LOCAL_DATABASE=true POSTGREST_URL=http://127.0.0.1:3001
unset GOOGLE_APPLICATION_CREDENTIALS GOOGLE_CLOUD_PROJECT GCLOUD_PROJECT FIREBASE_CONFIG
unset DEEPER_ECONOMY_V1
export DEEPER_PLAYTEST_ENABLED=true DEEPER_PLAYTEST_MAX_PLAYERS=100
# Mint an actual pre-cutoff emulator credential for the recovery regression.
# Admin's emulator always looks up users, even with checkRevoked=false, so
# keep this fixture alive and exercise the production timestamp decision.
if [[ ${1:-} == deletedGuest ]]; then
  PLAYTEST_OLD_GUEST=$(curl --noproxy '*' -fsS -H 'Content-Type: application/json' \
    -d '{"returnSecureToken":true}' \
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key')
fi
DEEPER_PLAYTEST_MIN_AUTH_TIME=$(date +%s)
export DEEPER_PLAYTEST_MIN_AUTH_TIME
sleep 1
pids=()
stop() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait || true
}
trap stop EXIT
ready() {
  for i in {1..240}; do
    kill -0 "$1" || return 1
    if curl -fs --max-time 1 "$2" >/dev/null; then return; fi
    sleep .25
  done
  echo "Timeout waiting for $2"
  return 1
}
node --import tsx server/index.ts &
pids+=("$!")
ready "$!" http://127.0.0.1:8787/api/world
node_modules/.bin/vite --host 127.0.0.1 --port 5173 --strictPort &
pids+=("$!")
ready "$!" http://127.0.0.1:5173/api/health
PLAYTEST_OLD_GUEST="${PLAYTEST_OLD_GUEST:-}" node tests/playtest/browser.mjs "$@"
