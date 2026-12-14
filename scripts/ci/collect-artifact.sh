#!/usr/bin/env bash
# D-16 / OPS-05: copy the final video, cover and props of the job a CI run worked on out of the
# (stopped) container, ready for actions/upload-artifact as video-<jobId>.
#
#   scripts/ci/collect-artifact.sh <container-name> <out-dir> [<last-stdout-line-file>]
#
# The job id is `.run.jobId` from the run summary (the publish command's last stdout line) when
# present, else the newest j_* job dir. Writes <out-dir>/video.mp4, cover.jpg, props.json and
# meta.json { jobId, sourceFile }, and appends job_id=<id> to $GITHUB_OUTPUT. No job dir in the
# container means no artifact: a warning and exit 0 (the publish step's exit code is what fails the job).
set -uo pipefail

if [ $# -lt 2 ]; then
  echo "usage: collect-artifact.sh <container-name> <out-dir> [<last-stdout-line-file>]" >&2
  exit 64
fi
NAME="$1"
OUT="$2"
SUMMARY="${3:-}"
JOB_ID_RE='^j_[0-9]{14}_[0-9a-f]{6}$'

warn() { echo "::warning::collect-artifact: $*" >&2; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

if ! docker cp "$NAME:/app/runs/." "$TMP/" >/dev/null 2>&1; then
  warn "no /app/runs in container $NAME; no video artifact"
  exit 0
fi

summary_field() {
  [ -n "$SUMMARY" ] && [ -s "$SUMMARY" ] || return 0
  jq -r "$1 // empty" "$SUMMARY" 2>/dev/null || true
}

JOB_ID=$(summary_field '.run.jobId')
if [ -z "$JOB_ID" ]; then
  # Newest job dir by modification time.
  JOB_ID=$(cd "$TMP" && ls -1dt j_* 2>/dev/null | head -n 1 || true)
fi
if [ -z "$JOB_ID" ]; then
  warn "no job dir in the container; no video artifact"
  exit 0
fi
if ! printf '%s' "$JOB_ID" | grep -Eq "$JOB_ID_RE"; then
  warn "unexpected job id; no video artifact"
  exit 0
fi
JOB_DIR="$TMP/$JOB_ID"
if [ ! -d "$JOB_DIR" ]; then
  warn "job dir $JOB_ID not found in the container; no video artifact"
  exit 0
fi

# The final video: the file the run summary names, else the QA-retry mix, else the first mix.
SOURCE=""
NAMED=$(summary_field '.run.videoPath')
if [ -n "$NAMED" ]; then
  BASE=$(basename "$NAMED")
  if printf '%s' "$BASE" | grep -Eq '^[A-Za-z0-9._-]+\.mp4$' && [ -f "$JOB_DIR/$BASE" ]; then SOURCE="$BASE"; fi
fi
if [ -z "$SOURCE" ]; then
  for candidate in video.r2.mp4 video.mp4; do
    if [ -f "$JOB_DIR/$candidate" ]; then SOURCE="$candidate"; break; fi
  done
fi

mkdir -p "$OUT"
if [ -n "$SOURCE" ]; then
  cp "$JOB_DIR/$SOURCE" "$OUT/video.mp4"
else
  warn "job $JOB_ID has no final video (the run stopped before the mix)"
fi
for f in cover.jpg props.json; do
  if [ -f "$JOB_DIR/$f" ]; then cp "$JOB_DIR/$f" "$OUT/$f"; fi
done
jq -n --arg jobId "$JOB_ID" --arg sourceFile "$SOURCE" \
  '{ jobId: $jobId, sourceFile: (if $sourceFile == "" then null else $sourceFile end) }' >"$OUT/meta.json"

if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "job_id=$JOB_ID" >>"$GITHUB_OUTPUT"
fi
echo "collect-artifact: job $JOB_ID, video ${SOURCE:-none}" >&2
