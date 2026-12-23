#!/bin/sh
# Install the latest Hako release.
#   wget -O - https://github.com/cosxs/hako/raw/main/scripts/install.sh | sh

set -e

REPO="cosxs/hako"

. /etc/openwrt_release

case "$DISTRIB_RELEASE" in
25.12*) ;;
*)
  echo "Hako requires OpenWrt 25.12, found $DISTRIB_RELEASE." >&2
  exit 1
  ;;
esac

if [ ! -e /etc/hako/state.json ] && { [ -e /etc/config/hako ] || [ -e /etc/hako/sing-box.json ]; }; then
  echo "Unmanaged Hako data found. Back up the old installation and use a clean configuration directory." >&2
  exit 1
fi
umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

APK="luci-app-hako.apk"
URL="https://github.com/$REPO/releases/latest/download/$APK"

echo "Downloading Hako..."
wget -qO "$tmp/$APK" "$URL"
wget -qO "$tmp/$APK.sha256" "$URL.sha256"
# busybox sha256sum -c resolves names relative to the cwd
if ! (cd "$tmp" && sha256sum -c -s "$APK.sha256"); then
  echo "Checksum verification failed." >&2
  exit 1
fi

apk update
apk add --allow-untrusted "$tmp/$APK"
/etc/init.d/rpcd reload
/etc/init.d/hako enable
/etc/init.d/hako running || /etc/init.d/hako start
ubus -t 15 wait_for luci.hako
ubus -t 12 call luci.hako config_read '{"scope":"settings"}' | jsonfilter -e '@.revision' | grep -q .
echo "Hako installed. The private sing-box core is managed automatically. Open Services > Hako in LuCI."
