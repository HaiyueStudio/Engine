#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob
chrome_dir=$(dirname "$(readlink -f "$(command -v google-chrome)")")
for backend in stock llvm; do
  report="comparison/$backend"
  bundle="$RUNNER_TEMP/chrome-$backend"
  mkdir -p "$report" "$bundle"
  cp -a --reflink=auto "$chrome_dir/." "$bundle/"
  if [[ $backend == llvm ]]; then
    install -m 755 "$RUNNER_TEMP/libvk_swiftshader-llvm.so" "$bundle/libvk_swiftshader.so"
    if cmp -s "$chrome_dir/libvk_swiftshader.so" "$bundle/libvk_swiftshader.so"; then
      echo "Driver substitution did not change the library" >&2
      exit 1
    fi
  fi
  cd "$bundle"
  sha256sum chrome libvk_swiftshader.so vk_swiftshader_icd.json > "$GITHUB_WORKSPACE/$report/chrome-files.sha256"
  cd "$GITHUB_WORKSPACE"
  cat /proc/sys/kernel/random/boot_id > "$report/boot-id.txt"
  cmp comparison/boot-id.txt "$report/boot-id.txt"
  export CHROME_PATH="$bundle/chrome"
  /usr/bin/time -p -o "$report/time.txt" node scripts/verify-ambient-occlusion-gpu-cost.mjs > "$report/gate.log" 2>&1 &
  gate_pid=$!
  # Record the library actually mapped into this browser's GPU process.
  for ((attempt=0; attempt<60; attempt++)); do
    for pid in $(pgrep -f -- '--type=gpu-process' || :); do
      if [[ $(sudo -n readlink "/proc/$pid/exe" || :) == "$CHROME_PATH" ]]; then
        if sudo -n cat "/proc/$pid/maps" | awk -v lib="$bundle/libvk_swiftshader.so" '$NF == lib { print; found=1 } END { exit !found }' > "$report/driver-maps.txt"; then
          break 2
        fi
      fi
    done
    if ! kill -0 "$gate_pid" 2>/dev/null; then break; fi
    sleep 1
  done
  rc=0
  wait "$gate_pid" || rc=$?
  echo "$rc" > "$report/exit-code.txt"
  cat "$report/time.txt"
  tail -n 25 "$report/gate.log"
  files=(artifacts/webgpu/ambient-occlusion-gpu-cost*.json)
  if (( ${#files[@]} )); then mv -- "${files[@]}" "$report/"; fi
done

# A timed-out control is a failed control. Retain its samples alongside the experiment.
# A successful experiment must also have loaded the intended library and run every case.
test -s comparison/stock/driver-maps.txt
test -s comparison/llvm/driver-maps.txt
test "$(cat comparison/llvm/exit-code.txt)" = 0
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAoCostMatrix } from './scripts/benchmark/ambient-occlusion-cost-model.mjs';
const result = JSON.parse(readFileSync('comparison/llvm/ambient-occlusion-gpu-cost.json'));
assert.equal(result.gate.status, 'passed');
assert.equal(result.adapter.architecture, 'swiftshader');
assert.equal(result.validation.errorCount, 0);
assert.equal(result.configuration.warmupCount, 8);
assert.equal(result.configuration.sampleCount, 30);
assert.deepEqual(result.cases.map(c => c.id), createAoCostMatrix().map(c => c.id));
for (const { gpu } of result.cases) {
  for (const phase of ['occlusion', 'denoise', 'upscale', 'total']) {
    assert.equal(gpu[phase].rawSamples.length, 30);
    assert.ok(gpu[phase].rawSamples.every(t => Number.isFinite(t) && t > 0));
  }
}
JS
