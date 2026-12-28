#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ ! -v K_SERVICE && ${NODE_ENV:-} != production ]] || exit 1
umask 077
mkdir -p .local
if [[ ! -s .local/password ]]; then openssl rand -hex 24 >.local/password; fi
if [[ ! -s .local/admin ]]; then openssl rand -hex 24 >.local/admin; fi
export LOCAL_PASSWORD=$(<.local/password)
export LOCAL_ADMIN=$(<.local/admin)
# Pin both daemon and project even when a remote Docker context is active.
case ${1:-} in
  ''|stop|reset) project=deeper-local ;;
  test|test-outage|test-clean) project=deeper-e2e ;;
  *) exit 1 ;;
esac
compose() {
  env -u DOCKER_CONTEXT -u DOCKER_HOST -u DOCKER_TLS -u DOCKER_TLS_VERIFY -u DOCKER_CERT_PATH \
    docker --host=unix:///var/run/docker.sock compose --env-file /dev/null \
    -p "$project" -f scripts/local-db/compose.yaml "$@"
}
if [[ ${1:-} == test-outage ]]; then
  compose stop rest
  exit
elif [[ ${1:-} == test-clean ]]; then
  compose down --volumes
  exit
elif [[ ${1:-} == reset || ${1:-} == test ]]; then
  compose down --volumes
elif [[ ${1:-} == stop ]]; then
  compose down
  exit
fi
compose up -d --wait db
# Migrations and grants succeed together. Record applied names outside public.
{
  echo 'CREATE SCHEMA IF NOT EXISTS local_setup;'
  echo 'CREATE TABLE IF NOT EXISTS local_setup.applied (name text PRIMARY KEY);'
  for file in sql/migrations/*.sql scripts/local-db/bootstrap.sql; do
    echo "SELECT NOT EXISTS (SELECT FROM local_setup.applied WHERE name='$file') AS pending \gset"
    echo '\if :pending'
    cat "$file"
    echo
    echo "INSERT INTO local_setup.applied VALUES ('$file');"
    echo '\endif'
  done
  cat scripts/local-db/grants.sql
  echo "NOTIFY pgrst, 'reload schema';"
} | compose exec -T db psql -X -U postgres -d deeper_local -1 -v ON_ERROR_STOP=1 -v password="$LOCAL_PASSWORD" -f -
compose up -d rest
curl -fsS --retry 20 --retry-all-errors --retry-delay 1 'http://127.0.0.1:3001/world_state?id=eq.earth'
