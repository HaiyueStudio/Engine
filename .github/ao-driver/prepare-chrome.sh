#!/usr/bin/env bash
set -euo pipefail
source .github/ao-driver/pins.env
driver="$RUNNER_TEMP/ao-driver/libvk_swiftshader.so"
printf '%s  %s\n' "$LLVM_SHA256" "$driver" | sha256sum --check
# Use a private copy so all other renderer checks still launch the runner's stock browser.
package="$RUNNER_TEMP/ao-chrome.deb"
url="https://dl.google.com/linux/chrome/deb/pool/main/g/google-chrome-stable/google-chrome-stable_${CHROME_VERSION}-1_amd64.deb"
curl --fail --silent --show-error --location --retry 3 "$url" --output "$package"
printf '%s  %s\n' "$CHROME_DEB_SHA256" "$package" | sha256sum --check
dpkg-deb -x "$package" "$RUNNER_TEMP/ao-browser"
bundle="$RUNNER_TEMP/ao-browser/opt/google/chrome"
printf '%s  %s\n' "$CHROME_SHA256" "$bundle/chrome" "$STOCK_SHA256" "$bundle/libvk_swiftshader.so" | sha256sum --check
test "$("$bundle/chrome" --product-version)" = "$CHROME_VERSION"
