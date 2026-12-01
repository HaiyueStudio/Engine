#!/usr/bin/env bash
set -euo pipefail
source .github/ao-driver/pins.env
test "$(git -C swiftshader-source rev-parse HEAD)" = "$SWIFTSHADER_REVISION"
build="$RUNNER_TEMP/driver-build"
cmake -S swiftshader-source -B "$build" -G Ninja \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ \
  -DREACTOR_BACKEND=LLVM -DSWIFTSHADER_BUILD_TESTS=OFF -DSWIFTSHADER_WARNINGS_AS_ERRORS=OFF
cmake --build "$build" --target vk_swiftshader --parallel "$(nproc)"
driver=$(find "$build" swiftshader-source -name libvk_swiftshader.so -type f -print -quit)
sha256sum "$driver"
printf '%s  %s\n' "$LLVM_SHA256" "$driver" | sha256sum --check
install -Dm755 "$driver" "$RUNNER_TEMP/ao-driver/libvk_swiftshader.so"
