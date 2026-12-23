#!/bin/sh
# Install the latest Hako release.
#   wget -O - https://github.com/cosxs/hako/raw/main/install.sh | sh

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

TAR="hako_openwrt-25.12.tar.gz"
URL="https://github.com/$REPO/releases/latest/download/$TAR"

echo "Downloading Hako..."
wget -qO "$tmp/$TAR" "$URL"
wget -qO "$tmp/$TAR.sha256" "$URL.sha256"
# busybox sha256sum -c resolves names relative to the cwd
if ! (cd "$tmp" && sha256sum -c -s "$TAR.sha256"); then
  echo "Checksum verification failed." >&2
  exit 1
fi
tar -xzf "$tmp/$TAR" -C "$tmp"

set -- "$tmp"/hako-[0-9]*.apk "$tmp"/luci-app-hako-[0-9]*.apk
[ -f "$1" ] && [ -f "$2" ] || { echo "Incomplete release" >&2; exit 1; }
for lang in $(apk info 2> /dev/null | sed -n 's/^luci-i18n-base-//p'); do
  for file in "$tmp"/luci-i18n-hako-"$lang"-[0-9]*.apk; do
    [ ! -f "$file" ] || set -- "$@" "$file"
  done
done

apk update
apk add --allow-untrusted "$@"
/etc/init.d/rpcd reload
/etc/init.d/hako enable
/etc/init.d/hako running || /etc/init.d/hako start
ubus -t 15 wait_for luci.hako
ubus -t 12 call luci.hako config_read '{"scope":"settings"}' | jsonfilter -e '@.revision' | grep -q .
echo "Hako installed. Open Services > Hako in LuCI and install sing-box under Settings."
