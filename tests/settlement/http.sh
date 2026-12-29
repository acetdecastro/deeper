#!/usr/bin/env bash
# Start fresh local PG/PostgREST and demo Auth. No shared E2E or development volumes.
set -euo pipefail
[[ ! -v K_SERVICE && ${NODE_ENV:-} != production ]]
unset DOCKER_CONTEXT DOCKER_HOST DOCKER_TLS DOCKER_TLS_VERIFY DOCKER_CERT_PATH
local_docker() { docker --host=unix:///var/run/docker.sock "$@"; }
net="deeper-contract-$(openssl rand -hex 8)"
password=$(openssl rand -hex 24)
tmp=$(mktemp -d)
export DEMO_PASSWORD=$(openssl rand -hex 24)
local_docker network create "$net" >/dev/null
cleanup() {
  if [[ -n ${emulator:-} ]]; then kill "$emulator" 2>/dev/null || true; wait "$emulator" || true; fi
  rm -rf "$tmp"
  local_docker rm -f "$net-rest" "$net-db" >/dev/null 2>&1 || true
  local_docker network rm "$net" >/dev/null
}
trap cleanup EXIT
local_docker run --pull=never --name "$net-db" --network "$net" --network-alias db --rm -d \
  -e POSTGRES_PASSWORD="$(openssl rand -hex 24)" postgres:16-alpine >/dev/null
local_docker exec "$net-db" sh -c 'until pg_isready -h 127.0.0.1 -U postgres; do sleep .2; done' >/dev/null
fixture() {
  local_docker exec -i "$net-db" psql -Xq -1 -v ON_ERROR_STOP=1 -U postgres -v password="$password" -f -
}
cat sql/migrations/*.sql scripts/local-db/{bootstrap,grants}.sql | fixture
local_docker run --pull=never --name "$net-rest" --network "$net" --rm -d -p 127.0.0.1:3001:3000 \
  -e PGRST_DB_URI="postgres://authenticator:$password@db:5432/postgres" \
  -e PGRST_DB_ANON_ROLE=service_role postgrest/postgrest:v12.2.12 >/dev/null
curl --silent --fail --retry 20 --retry-all-errors --retry-delay 1 http://127.0.0.1:3001/world_state >/dev/null
cp scripts/firebase.json "$tmp/"
bin="$PWD/node_modules/.bin"
(cd "$tmp" && exec env -i PATH="$bin:$PATH" HOME="$tmp" CI=true NO_UPDATE_NOTIFIER=1 \
  firebase emulators:start --only auth --project demo-deeper) >"$tmp/emulator.log" 2>&1 &
emulator=$!
for i in {1..120};do
  kill -0 "$emulator" || exit 1
  if curl -fs http://127.0.0.1:9099/ >/dev/null;then break;fi
  sleep .5
done
kill -0 "$emulator"
node tests/settlement/http.mjs disabled
fixture <<'SQL'
UPDATE economy.expeditions SET archived_ticks=(SELECT depth_ticks FROM world_state);
INSERT INTO economy.expeditions VALUES (2,1,floor(extract(epoch FROM now())*1000),NULL,true);
UPDATE world_state SET world_generation=2,depth_ticks=0,total_depth_meters=0,world_revision=0;
SQL
node tests/settlement/http.mjs enabled
