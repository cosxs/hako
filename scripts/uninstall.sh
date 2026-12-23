#!/bin/sh
#   wget -O - https://github.com/cosxs/hako/raw/main/scripts/uninstall.sh | sh
# Preserve configuration and endpoint identities unless --purge is explicit.
set -eu
purge=0
case "${1:-}" in
  --purge) purge=1 ;;
  '') ;;
  *) echo 'Usage: uninstall.sh [--purge]' >&2; exit 2 ;;
esac
if [ -x /etc/init.d/hako ]; then
  /etc/init.d/hako disable
  /etc/init.d/hako stop
  [ ! -e /var/run/hako/network.json ] || { echo 'Network cleanup failed' >&2; exit 1; }
fi
if apk info -e luci-app-hako >/dev/null 2>&1; then
  apk del luci-app-hako
  /etc/init.d/rpcd reload
fi
rm -rf /var/run/hako /var/log/hako
if [ "$purge" = 1 ]; then
  rm -rf /etc/config/hako /etc/hako
  echo "Hako and its data removed."
else
  echo "Hako and its private core removed. Settings and profiles retained."
fi
