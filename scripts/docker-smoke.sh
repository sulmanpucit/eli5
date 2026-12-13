#!/usr/bin/env bash
# Docker smoke test for the ELI5 pipeline image (FND-07).
#
#   bash scripts/docker-smoke.sh              fake mode: build, run with fake adapters, check the MP4
#   bash scripts/docker-smoke.sh --dry-run    same, but `run --dry-run` (never publishes)
#   bash scripts/docker-smoke.sh --fresh      drop the runs/data volumes first (no resume of old jobs)
#   ENV_FILE=.env bash scripts/docker-smoke.sh
#                                             real mode: copies config/local.yaml into a named volume,
#                                             passes ELI5_CONFIG_FILE + --env-file, and fails on any
#                                             fake provider or fake_ upload id
#   PLATFORM=linux/amd64 bash scripts/docker-smoke.sh
#                                             CI parity build (slow under emulation on Apple Silicon)
#   bash scripts/docker-smoke.sh --bench-only build, then only the render benchmark (section 6)
#   bash scripts/docker-smoke.sh --no-bench   skip the render benchmark
#   BENCH_CPUS=2 BENCH_MEM=7g                 benchmark limits (default: GitHub's private-repo runner, 2 vCPU)
#
# Named volumes only: Docker Desktop denies bind mounts of /Applications/MAMP/htdocs (RESEARCH
# Pitfall 7), so files move in and out with `docker cp` through a short-lived helper container.
set -euo pipefail

cd "$(dirname "$0")/.."

IMAGE="${IMAGE:-eli5:dev}"
RUNS_VOL=eli5-smoke-runs
DATA_VOL=eli5-smoke-data
CONFIG_VOL=eli5-smoke-config
OUT_DIR=.smoke

DRY_RUN=0
FRESH=0
BENCH=1
BENCH_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --fresh) FRESH=1 ;;
    --bench-only) BENCH_ONLY=1 ;;
    --no-bench) BENCH=0 ;;
    *) echo "docker-smoke: unknown argument '$arg'" >&2; exit 64 ;;
  esac
done

REAL=0
if [ -n "${ENV_FILE:-}" ]; then
  REAL=1
  if [ ! -f "$ENV_FILE" ]; then
    echo "docker-smoke: ENV_FILE='$ENV_FILE' does not exist (real mode needs an env file with the secrets)" >&2
    exit 1
  fi
  if [ ! -f config/local.yaml ]; then
    echo "docker-smoke: real mode (ENV_FILE set) needs config/local.yaml; copy config/real.example.yaml to it first" >&2
    exit 1
  fi
fi

HELPER=""
BENCH_CTR=""
cleanup() {
  if [ -n "$HELPER" ]; then docker rm -f "$HELPER" >/dev/null 2>&1 || true; fi
  if [ -n "$BENCH_CTR" ]; then docker rm -f "$BENCH_CTR" >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

start_helper() { # $1 = extra -v args
  HELPER="eli5-smoke-helper-$$-$RANDOM"
  # shellcheck disable=SC2086
  docker run -d --name "$HELPER" $1 --entrypoint sleep "$IMAGE" infinity >/dev/null
}
stop_helper() {
  docker rm -f "$HELPER" >/dev/null
  HELPER=""
}

# JSON helper: runs node from the image so the host needs nothing but Docker.
json() { # $1 = JS expression over `j` (parsed stdin); prints the result
  docker run --rm -i --entrypoint node "$IMAGE" -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const j = JSON.parse(s); const r = ('"$1"');
      process.stdout.write(typeof r === "string" ? r : JSON.stringify(r));
    });'
}

# 1. Build ---------------------------------------------------------------------------------------
BUILD_ARGS=(-t "$IMAGE")
if [ -n "${PLATFORM:-}" ]; then BUILD_ARGS+=(--platform "$PLATFORM"); fi
echo "docker-smoke: building $IMAGE ${PLATFORM:+($PLATFORM)}" >&2
BUILD_START=$(date +%s)
docker build "${BUILD_ARGS[@]}" . >&2
BUILD_S=$(( $(date +%s) - BUILD_START ))
IMAGE_SIZE=$(docker image inspect "$IMAGE" --format '{{.Size}}')

# 1b. Phase 2 audio filters: the speed stage (atempo) and the music mix (sidechaincompress, alimiter)
# need these in the image's ffmpeg.
FILTERS=$(docker run --rm --entrypoint ffmpeg "$IMAGE" -hide_banner -filters 2>/dev/null)
MISSING_FILTERS=""
for f in atempo sidechaincompress alimiter; do
  if ! printf '%s\n' "$FILTERS" | grep -Eq "^ [^ ]+ +$f "; then MISSING_FILTERS="$MISSING_FILTERS $f"; fi
done
if [ -n "$MISSING_FILTERS" ]; then
  echo "docker-smoke: ffmpeg in $IMAGE lacks filter(s):$MISSING_FILTERS" >&2
  exit 1
fi
echo "docker-smoke: ffmpeg filters present: atempo sidechaincompress alimiter" >&2

# 6. Render benchmark (D-05): the committed real-run fixture through props, render, cover, mix and QA
# with GitHub-runner limits. No secrets, no paid call; bench.json comes out with docker cp.
run_bench() {
  BENCH_CTR="eli5-smoke-bench-$$-$RANDOM"
  local args=(--name "$BENCH_CTR" --cpus="${BENCH_CPUS:-2}" --memory="${BENCH_MEM:-7g}" -e ELI5_RENDER_GL=swangle)
  if [ -n "${PLATFORM:-}" ]; then args+=(--platform "$PLATFORM"); fi
  if [ -n "${ELI5_RENDER_CONCURRENCY:-}" ]; then args+=(-e "ELI5_RENDER_CONCURRENCY=$ELI5_RENDER_CONCURRENCY"); fi
  if [ -n "${ELI5_X264_PRESET:-}" ]; then args+=(-e "ELI5_X264_PRESET=$ELI5_X264_PRESET"); fi
  mkdir -p "$OUT_DIR"
  echo "docker-smoke: bench with --cpus=${BENCH_CPUS:-2} --memory=${BENCH_MEM:-7g}" >&2
  set +e
  docker run "${args[@]}" "$IMAGE" bench --fixture apps/video/fixtures/bench --out /app/runs/bench >"$OUT_DIR/bench.stdout" 2>"$OUT_DIR/bench.stderr.log"
  local rc=$?
  set -e
  rm -rf "$OUT_DIR/bench"
  docker cp "$BENCH_CTR:/app/runs/bench" "$OUT_DIR/bench" >/dev/null 2>&1 || true
  docker rm -f "$BENCH_CTR" >/dev/null
  BENCH_CTR=""
  if [ ! -f "$OUT_DIR/bench/bench.json" ]; then
    tail -n 20 "$OUT_DIR/bench.stderr.log" >&2
    echo "docker-smoke: bench wrote no bench.json (exit $rc)" >&2
    exit 1
  fi
  local qa
  qa=$(json 'String(j.qa.passed)' <"$OUT_DIR/bench/bench.json")
  if [ "$qa" != "true" ]; then
    echo "docker-smoke: bench QA failed: $(json 'j.qa.checks.filter((c) => !c.passed).map((c) => c.id + " (" + c.value + ")").join("; ")' <"$OUT_DIR/bench/bench.json")" >&2
    exit 1
  fi
  if [ "$rc" -ne 0 ]; then
    echo "docker-smoke: bench exited with $rc (render over budget?)" >&2
    exit "$rc"
  fi
  echo "DOCKER BENCH OK $(json '`frames=${j.frames} bundleMs=${j.bundleMs} renderMs=${j.renderMs} sPerFrame=${j.sPerFrame} renderers=${JSON.stringify(j.framesByRenderer)} cutawayFrames=${j.cutawayFrames} cpuQuota=${j.host.cpuQuota} preset=${j.render.x264Preset} concurrency=${j.render.concurrency} gl=${j.render.gl} coverage="${j.qa.checks.find((c) => c.id === "coverage")?.value}"`' <"$OUT_DIR/bench/bench.json")"
}

if [ "$BENCH_ONLY" = 1 ]; then
  run_bench
  exit 0
fi

if [ "$FRESH" = 1 ]; then
  docker volume rm -f "$RUNS_VOL" "$DATA_VOL" >/dev/null
fi

# 2. Real mode: ship config/local.yaml into a named volume ------------------------------------------
RUN_ARGS=(--rm -v "$RUNS_VOL:/app/runs" -v "$DATA_VOL:/app/.data")
if [ -n "${PLATFORM:-}" ]; then RUN_ARGS+=(--platform "$PLATFORM"); fi
if [ "$REAL" = 1 ]; then
  start_helper "-v $CONFIG_VOL:/app/config-local"
  docker cp config/local.yaml "$HELPER:/app/config-local/local.yaml"
  stop_helper
  RUN_ARGS+=(--env-file "$ENV_FILE" -v "$CONFIG_VOL:/app/config-local:ro" -e ELI5_CONFIG_FILE=/app/config-local/local.yaml)
fi

# 3. Run -----------------------------------------------------------------------------------------
RUN_CMD=(run)
if [ "$DRY_RUN" = 1 ]; then RUN_CMD+=(--dry-run); fi
mkdir -p "$OUT_DIR"
STDERR_LOG="$OUT_DIR/last-run.stderr.log"
echo "docker-smoke: running '${RUN_CMD[*]}' (mode: $([ "$REAL" = 1 ] && echo real || echo fake))" >&2
set +e
STDOUT=$(docker run "${RUN_ARGS[@]}" "$IMAGE" "${RUN_CMD[@]}" 2>"$STDERR_LOG")
RC=$?
set -e
cat "$STDERR_LOG" >&2
if [ "$RC" -ne 0 ]; then
  echo "docker-smoke: container exited with $RC" >&2
  exit "$RC"
fi
SUMMARY=$(printf '%s\n' "$STDOUT" | tail -n 1)

OUTCOME=$(printf '%s' "$SUMMARY" | json 'j.outcome')
JOB_ID=$(printf '%s' "$SUMMARY" | json 'j.jobId')
VIDEO_PATH=$(printf '%s' "$SUMMARY" | json 'j.videoPath ?? ""')
BUNDLE_MS=$(printf '%s' "$SUMMARY" | json 'String(j.timings?.bundleMs ?? "n/a")')
RENDER_MS=$(printf '%s' "$SUMMARY" | json 'String(j.timings?.renderMs ?? "n/a")')
if [ -z "$VIDEO_PATH" ]; then
  echo "docker-smoke: run finished with outcome '$OUTCOME' and no videoPath" >&2
  exit 1
fi

# 4. Real-mode guards (T-01-38): never report success for a run that silently used fakes ----------
if [ "$REAL" = 1 ]; then
  EXPECTED=published
  if [ "$DRY_RUN" = 1 ]; then EXPECTED=dry_run_complete; fi
  if [ "$OUTCOME" != "$EXPECTED" ]; then
    echo "docker-smoke: real mode expected outcome '$EXPECTED', got '$OUTCOME'" >&2
    exit 1
  fi
  FAKE_IDS=$(printf '%s' "$SUMMARY" | json '(j.uploads ?? []).filter((u) => String(u.remoteId ?? "").startsWith("fake_")).length')
  if [ "$FAKE_IDS" != "0" ]; then
    echo "docker-smoke: real mode produced $FAKE_IDS upload(s) with a fake_ remoteId" >&2
    exit 1
  fi
  STARTUP=$(grep -m1 '"eli5 run starting"' "$STDERR_LOG" || true)
  if [ -z "$STARTUP" ]; then
    echo "docker-smoke: startup log line with effective providers not found" >&2
    exit 1
  fi
  # WR-09: a fake music bed (test tones) or fake topic source must never pass a real run either.
  # WR-05: nor fake stock (testsrc2 colour bars in the cutaway cards); keyless real runs use stock.provider off.
  FAKES=$(printf '%s' "$STARTUP" | json '["topics","llm","tts","music","stock","publisher.youtube"].filter((k) => j.providers?.[k] === "fake").join(",")')
  if [ -n "$FAKES" ]; then
    echo "docker-smoke: real mode is using fake provider(s): $FAKES" >&2
    exit 1
  fi
fi

# 5. Extract + probe -----------------------------------------------------------------------------
start_helper "-v $RUNS_VOL:/app/runs"
PROBE=$(docker exec "$HELPER" ffprobe -v error -show_entries stream=codec_type,codec_name,width,height,channels:format=duration -of json "$VIDEO_PATH")
# WR-09: EBU R128 integrated loudness and true peak of the published file (last Summary block wins).
LOUDNESS=$(docker exec "$HELPER" ffmpeg -hide_banner -nostats -i "$VIDEO_PATH" -map 0:a:0 -filter:a ebur128=peak=true -f null - 2>&1 \
  | awk '/Summary:/ { s = 1 } s && $1 == "I:" { i = $2 } s && $1 == "Peak:" { p = $2 } END { print i, p }')
# Phase 2: the render stage writes video.voice.mp4 and the mix stage writes the published video.mp4.
JOB_DIR=$(dirname "$VIDEO_PATH")
for f in video.voice.mp4 video.mp4; do
  if ! docker exec "$HELPER" test -s "$JOB_DIR/$f"; then
    echo "docker-smoke: $JOB_DIR/$f is missing or empty" >&2
    exit 1
  fi
done
docker cp "$HELPER:$VIDEO_PATH" "$OUT_DIR/$JOB_ID.mp4" >/dev/null
stop_helper

CHECK=$(printf '%s' "$PROBE" | json '(() => {
  const v = j.streams.find((s) => s.codec_type === "video");
  const a = j.streams.find((s) => s.codec_type === "audio");
  const errs = [];
  if (!v) errs.push("no video stream");
  else {
    if (v.width !== 1080 || v.height !== 1920) errs.push(`size ${v.width}x${v.height}`);
    if (v.codec_name !== "h264") errs.push(`video codec ${v.codec_name}`);
  }
  if (!a) errs.push("no audio stream");
  else {
    if (a.codec_name !== "aac") errs.push(`audio codec ${a.codec_name}`);
    if (a.channels !== 2) errs.push(`audio channels ${a.channels} (expected stereo)`);
  }
  const d = Number(j.format?.duration);
  if (!(d >= 62 && d <= 88)) errs.push(`duration ${d}s outside 62-88 s`);
  return errs.join("; ");
})()')
if [ -n "$CHECK" ]; then
  echo "docker-smoke: MP4 check failed: $CHECK" >&2
  exit 1
fi
read -r LUFS_I TRUE_PEAK <<EOF_LOUD
$LOUDNESS
EOF_LOUD
if ! awk -v i="$LUFS_I" -v p="$TRUE_PEAK" 'BEGIN { if (i == "" || p == "") exit 1; d = i + 14; if (d < 0) d = -d; exit !(d <= 0.5 && p <= -1.0) }'; then
  echo "docker-smoke: loudness check failed: integrated ${LUFS_I:-?} LUFS (want -14 +/- 0.5), true peak ${TRUE_PEAK:-?} dBTP (want <= -1.0)" >&2
  exit 1
fi
DURATION_S=$(printf '%s' "$PROBE" | json 'Number(j.format.duration).toFixed(2)')

SIZE_MB=$(( IMAGE_SIZE / 1024 / 1024 ))
if [ "$REAL" = 1 ]; then
  REMOTE=$(printf '%s' "$SUMMARY" | json '(j.uploads ?? []).map((u) => `${u.platform}:${u.remoteId}`).join(",") || "none (dry run)"')
  echo "DOCKER REAL OK outcome=$OUTCOME remoteId=$REMOTE duration=${DURATION_S}s loudness=${LUFS_I}LUFS truePeak=${TRUE_PEAK}dBTP bundleMs=$BUNDLE_MS renderMs=$RENDER_MS"
else
  echo "DOCKER SMOKE OK outcome=$OUTCOME video=$OUT_DIR/$JOB_ID.mp4 1080x1920 h264+aac(stereo) duration=${DURATION_S}s loudness=${LUFS_I}LUFS truePeak=${TRUE_PEAK}dBTP"
fi
echo "bundleMs=$BUNDLE_MS renderMs=$RENDER_MS buildS=$BUILD_S imageMB=$SIZE_MB"

if [ "$BENCH" = 1 ]; then
  run_bench
fi
