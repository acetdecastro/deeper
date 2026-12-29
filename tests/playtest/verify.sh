#!/usr/bin/env bash
# Run from the repository root. Tests use only new, randomly named containers
# on the local Docker socket. No shared volumes, SQL URLs or remote images.
set -euo pipefail
[[ ! -v K_SERVICE && ${NODE_ENV:-} != production ]]
mode=${1:-}
case "$mode" in
  pg|boundary|http) ;;
  stack) shift; [[ $# -gt 0 ]] || { echo 'stack requires a command' >&2; exit 2; } ;;
  *) echo 'Usage: bash tests/playtest/verify.sh pg|boundary|http|stack COMMAND...' >&2; exit 2 ;;
esac
unset DOCKER_CONTEXT DOCKER_HOST DOCKER_TLS DOCKER_TLS_VERIFY DOCKER_CERT_PATH DEEPER_ECONOMY_V1
local_docker() { docker --host=unix:///var/run/docker.sock "$@"; }
name="deeper-admission-$(openssl rand -hex 10)"
export PLAYTEST_DB_CONTAINER="$name-db" PLAYTEST_REST_CONTAINER="$name-rest"
umask 077
mkdir -p .local
tmp=$(mktemp -d "$PWD/.local/admission.XXXXXXXX")
cleanup() {
  if [[ -n ${emulator:-} ]]; then kill "$emulator" 2>/dev/null || true; wait "$emulator" || true; fi
  local_docker rm -f "$PLAYTEST_DB_CONTAINER" "$PLAYTEST_REST_CONTAINER" >/dev/null 2>&1 || true
  if [[ $mode != pg && $mode != boundary ]]; then local_docker network rm "$name" >/dev/null || true; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
net=none
if [[ $mode != pg && $mode != boundary ]]; then
  node --input-type=module <<'JS'
import { createServer } from 'node:net';
for (const port of [3001, 9099, 4400, 4500, 18873, 18874]) {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  server.close();
}
JS
  local_docker network create "$name" >/dev/null
  net=$name
fi
POSTGRES_PASSWORD=$(openssl rand -hex 24) local_docker run --pull=never --name "$PLAYTEST_DB_CONTAINER" \
  --network "$net" --rm -d -e POSTGRES_PASSWORD postgres:16-alpine -c max_connections=240 >/dev/null
db() { local_docker exec -i "$PLAYTEST_DB_CONTAINER" "$@"; }
db sh -c 'until pg_isready -h 127.0.0.1 -U postgres; do sleep .2; done' </dev/null >/dev/null
password=$(openssl rand -hex 24)
sql() { db psql -XqAt -1 -v ON_ERROR_STOP=1 -U postgres -v password="$password" -f -; }
cat sql/migrations/20261228*.sql scripts/local-db/{bootstrap,grants}.sql | sql
install_admission() {
  cat sql/playtest/001_admission.sql scripts/local-db/grants.sql | sql
  [[ $(sql <<<"SELECT to_regnamespace('economy') IS NULL;") == t ]]
}
if [[ $mode == boundary ]]; then
  install_admission
  sql < tests/playtest/boundary.sql
  echo "Mantle cap, surplus, receipt replay, stale clients and legacy isolation passed"
  exit 0
fi
if [[ $mode == pg ]]; then
  install_admission
  source tests/playtest/concurrency.sh
  exit 0
fi

if [[ $mode == stack ]]; then
  install_admission
  [[ $(sql <<<"SELECT total_depth_meters FROM world_state;") == 0 ]]
fi
PGRST_DB_URI="postgres://authenticator:$password@$PLAYTEST_DB_CONTAINER:5432/postgres" \
  local_docker run --pull=never --name "$PLAYTEST_REST_CONTAINER" --network "$net" --rm -d \
  -p 127.0.0.1:3001:3000 -e PGRST_DB_URI -e PGRST_DB_ANON_ROLE=service_role \
  postgrest/postgrest:v12.2.12 >/dev/null
curl --silent --fail --retry 20 --retry-all-errors --retry-delay 1 http://127.0.0.1:3001/world_state >/dev/null
cp scripts/firebase.json "$tmp/"
bin="$PWD/node_modules/.bin"
(cd "$tmp" && exec env -i PATH="$bin:$PATH" HOME="$tmp" CI=true NO_UPDATE_NOTIFIER=1 \
  firebase emulators:start --only auth --project demo-deeper) >"$tmp/emulator.log" 2>&1 &
emulator=$!
for i in {1..120}; do
  kill -0 "$emulator"
  if curl -fs http://127.0.0.1:9099/ >/dev/null; then break; fi
  sleep .5
done
kill -0 "$emulator"
curl -fs http://127.0.0.1:9099/ >/dev/null
if [[ $mode == stack ]]; then
  echo 'Playtest stack ready'
  "$@"
  exit 0
fi
node tests/playtest/http.mjs legacy
install_admission
[[ $(sql <<<"SELECT total_depth_meters FROM world_state;") == 10 ]]
sql <<<"NOTIFY pgrst, 'reload schema';"
for i in {1..20}; do
  schema=$(curl --silent --fail http://127.0.0.1:3001/)
  [[ $schema == *'/rpc/playtest_lease'* ]] && break
  sleep .5
done
[[ $schema == *'/rpc/playtest_lease'* ]]
node tests/playtest/http.mjs admitted
