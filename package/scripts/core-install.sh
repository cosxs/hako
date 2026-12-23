#!/bin/sh
# Stage the paired OpenWrt binary without running the APK's package scripts.
# The worker owns install.lock and publishes the binary under switch.lock.
set -eu
umask 077
. /usr/share/hako/common.sh
. /etc/openwrt_release

fail() {
  echo "Error: $1" >&2
  exit 1
}

# Exit 10 means the existing binary satisfies the request. No switch is needed.
current=$(core_version)
if version_ge "$current" "$CORE_MIN_VERSION"; then
  # A repair may replace the paired build but must never downgrade a newer one.
  if [ "$1" = ensure ] || [ "$current" != "$CORE_MIN_VERSION" ]; then exit 10; fi
fi

require_space() {
  free=$(df -k "$1" | awk 'END { print $4 }')
  [ -n "$free" ] && [ -n "$2" ] && [ "$free" -gt "$(( ($2 + 1023) / 1024 ))" ] || {
    echo "Insufficient space on $1" >&2
    exit 11
  }
}

file="$2/package.apk"
name="sing-box_${CORE_MIN_VERSION}_openwrt_${DISTRIB_ARCH}.apk"
echo "Downloading $name"
release=$(uclient-fetch -q -T 30 -O - "https://api.github.com/repos/SagerNet/sing-box/releases/tags/v$CORE_MIN_VERSION") ||
  fail "Unable to query sing-box $CORE_MIN_VERSION"
asset=$(printf '%s' "$release" | jsonfilter -e "@.assets[@.name='$name']") ||
  fail "No package for $DISTRIB_ARCH"
digest=$(printf '%s' "$asset" | jsonfilter -e '@.digest')
[ "${digest#sha256:}" != "$digest" ] && [ "${#digest}" -eq 71 ] || fail "Missing release checksum"
size=$(printf '%s' "$asset" | jsonfilter -e '@.size')
require_space "$2" "$size"
uclient-fetch -q -T 60 -O "$file" "https://github.com/SagerNet/sing-box/releases/download/v$CORE_MIN_VERSION/$name" ||
  fail "Download failed"
printf '%s  %s\n' "${digest#sha256:}" "$file" | sha256sum -c -s - || fail "Checksum mismatch"

# Extract beside the target so the final rename is atomic even on overlayfs.
dir=${CORE%/*}
stage="$dir/.extract"
[ ! -e "$2/cancel" ] && [ ! -e "$RUN_DIR/stopping" ] || fail "Cancelled"
mkdir -p "$dir"
rm -rf "$stage"
rm -f "$CORE.new"
size=$(apk adbdump "$file" | sed -n 's/^  installed-size: //p')
require_space "$dir" "$size"
mkdir -m 700 "$stage"
trap 'rm -rf "$stage"' EXIT
(cd "$stage" && apk extract --allow-untrusted "$file") || fail "Extraction failed"
binary="$stage/usr/bin/sing-box"
[ -f "$binary" ] && [ ! -L "$binary" ] || fail "Missing sing-box executable"
chmod 755 "$binary"
"$binary" version | grep -Fxq "sing-box version $CORE_MIN_VERSION" || fail "Invalid core version"
mv -f "$binary" "$CORE.new"
