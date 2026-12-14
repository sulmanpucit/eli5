#!/usr/bin/env bash
# OPS-01 / T-04-06-01: run one `pnpm eli5 ...` command in the pipeline image on a GitHub runner.
#
#   scripts/ci/run-eli5.sh <container-name> [--in <host-path>:<container-path>]... -- <eli5 args...>
#
# Secrets and variables are passed by NAME only (`-e NAME`): docker reads each value from this step's
# environment, so no value is ever written to disk (no env file) or printed (no xtrace, no echo).
# The container is created (not --rm) so collect-artifact.sh can copy the job dir out afterwards.
# Each --in pair is copied into the created container before it starts (for example a downloaded
# artifact for the upload retry). Exits with the container's exit code.
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "usage: run-eli5.sh <container-name> [--in <host-path>:<container-path>]... -- <eli5 args...>" >&2
  exit 64
fi
NAME="$1"
shift
if ! printf '%s' "$NAME" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$'; then
  echo "run-eli5.sh: invalid container name" >&2
  exit 64
fi

COPY_IN=()
while [ $# -gt 0 ]; do
  case "$1" in
    --in)
      if [ $# -lt 2 ] || [[ "$2" != *:* ]]; then
        echo "run-eli5.sh: --in needs <host-path>:<container-path>" >&2
        exit 64
      fi
      COPY_IN+=("$2")
      shift 2
      ;;
    --)
      shift
      break
      ;;
    *)
      echo "run-eli5.sh: unexpected argument before --: $1" >&2
      exit 64
      ;;
  esac
done

# Every name the pipeline may read in CI. Only names with a non-empty value are passed.
PASS_ENV=(
  ANTHROPIC_API_KEY
  FAL_KEY
  TOKEN_ENC_KEY
  GOOGLE_OAUTH_CLIENT_ID
  GOOGLE_OAUTH_CLIENT_SECRET
  TURSO_DATABASE_URL
  TURSO_AUTH_TOKEN
  TELEGRAM_BOT_TOKEN
  TELEGRAM_CHAT_ID
  PEXELS_API_KEY
  PIXABAY_API_KEY
  ELI5_KILL_SWITCH
  ELI5_YOUTUBE_PRIVACY
  ELI5_RECONCILE_AUTO_REUPLOAD
  ELI5_CONFIG_FILE
  GITHUB_RUN_ID
  GITHUB_SERVER_URL
  GITHUB_REPOSITORY
)

args=(--name "$NAME" -e ELI5_RENDER_GL=swangle)
for var in "${PASS_ENV[@]}"; do
  if [ -n "${!var:-}" ]; then
    args+=(-e "$var")
  fi
done

docker create "${args[@]}" "${IMAGE:-eli5:ci}" "$@" >/dev/null

for pair in ${COPY_IN[@]+"${COPY_IN[@]}"}; do
  host="${pair%%:*}"
  dest="${pair#*:}"
  docker cp "$host" "$NAME:$dest"
done

set +e
docker start -a "$NAME"
rc=$?
set -e
if [ "$rc" -eq 0 ]; then
  # `docker start -a` returns the container's exit code; read it back in case attach itself failed.
  rc=$(docker inspect --format '{{.State.ExitCode}}' "$NAME" 2>/dev/null || echo "$rc")
fi
exit "$rc"
