#!/usr/bin/env bash
# Starts the Postgres a CI job tests against, as the container "postgres"
# on localhost:5432, and waits until it takes connections.
#
# A step, not a service container: a service container's Docker Hub
# credentials cannot be left out, and with the secrets empty (Dependabot
# and fork pull requests) the job is refused before it starts. Run after
# the "Sign in to Docker Hub" step, which does nothing without the
# secrets, so the pull is signed in where it can be and anonymous where
# it cannot.
set -euo pipefail

docker run -d --name postgres -p 5432:5432 \
  -e POSTGRES_USER=stoop -e POSTGRES_PASSWORD=stoop -e POSTGRES_DB=stoop \
  postgres:16-alpine >/dev/null

# Asked over TCP: the image's first start runs a setup server that only
# listens on its socket, so this passes only once the real one is up.
for _ in $(seq 1 60); do
  if docker exec postgres pg_isready -q -h localhost -U stoop -d stoop; then
    exit 0
  fi
  docker inspect -f '{{.State.Running}}' postgres | grep -q true || break
  sleep 1
done
echo "Postgres did not come up on :5432" >&2
docker logs postgres >&2
exit 1
