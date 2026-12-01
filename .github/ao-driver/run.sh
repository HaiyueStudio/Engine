#!/usr/bin/env bash
set -euo pipefail
source .github/ao-driver/pins.env
mode=${1:?expected stock-pixels, llvm-pixels or full}
report="artifacts/ao-driver/$mode"
bundle="$RUNNER_TEMP/ao-browser/opt/google/chrome"
export CHROME_PATH="$bundle/chrome"
mkdir -p "$report"
case "$mode" in
  stock-pixels|llvm-pixels)
    export AO_PIXEL_OUTPUT="$report"
    command=(node scripts/verify-ambient-occlusion-example.mjs)
    ;;
  full)
    command=(npm run verify:ambient-occlusion:performance)
    ;;
  *) echo "Unexpected AO driver mode: $mode" >&2; exit 2 ;;
esac
library="$bundle/libvk_swiftshader.so"
expected="$STOCK_SHA256"
if [[ $mode != stock-pixels ]]; then
  install -m 755 "$RUNNER_TEMP/ao-driver/libvk_swiftshader.so" "$library"
  expected="$LLVM_SHA256"
fi
if [[ $mode == llvm-pixels ]]; then export AO_PIXEL_REFERENCE="artifacts/ao-driver/stock-pixels"; fi
printf '%s  %s\n' "$expected" "$library" "$CHROME_SHA256" "$CHROME_PATH" | sha256sum --check
sha256sum "$library" "$CHROME_PATH" > "$report/loaded-files.sha256"
cp .github/ao-driver/pins.env "$report/"
git rev-parse HEAD > "$report/engine-revision.txt"
/usr/bin/time -p -o "$report/time.txt" "${command[@]}" > "$report/gate.log" 2>&1 &
gate_pid=$!
# Observe the real Chrome GPU process. Matching its executable excludes the other installed Chrome.
while kill -0 "$gate_pid" 2>/dev/null; do
  for pid in $(pgrep -f -- '--type=gpu-process' || :); do
    if [[ $(sudo -n readlink "/proc/$pid/exe" || :) == "$CHROME_PATH" ]]; then
      if sudo -n cat "/proc/$pid/maps" | awk -v lib="$library" '$NF == lib { print; found=1 } END { exit !found }' > "$report/driver-maps.txt"; then
        break 2
      fi
    fi
  done
  sleep 1
done
rc=0
wait "$gate_pid" || rc=$?
cat "$report/time.txt"
tail -n 25 "$report/gate.log"
if (( rc )); then exit "$rc"; fi
if [[ ! -s "$report/driver-maps.txt" ]]; then echo "GPU process did not map $library ($mode)" >&2; exit 1; fi
if [[ $mode == full ]]; then
  jq -e '.status == "passed" and .gate.status == "passed" and .artifactValidation.status == "passed"
    and .adapter.vendor == "google" and .adapter.architecture == "swiftshader"
    and .configuration.warmupCount == 8 and .configuration.sampleCount == 30 and (.cases | length == 18)
    and all(.cases[].gpu[]; (.rawSamples | length == 30) and all(.rawSamples[]; . > 0))' \
    artifacts/webgpu/ambient-occlusion-gpu-cost.json
fi
