#!/bin/sh
# procd runs a private copy in tmpfs so apk can replace Hako itself.
set -eu
umask 077
cd /var/run/hako
version=$1
digest=$2
url="https://github.com/cosxs/hako/releases/download/v$version/luci-app-hako.apk"
dir=
finish() {
  [ -z "$dir" ] || rm -rf "$dir"
  printf '{"version":"%s","error":%s}\n' "$version" "${error:-null}" > upgrade.json.next
  mv -f upgrade.json.next upgrade.json
}
error='"upgrade_failed"'
trap finish EXIT
trap 'exit 1' INT TERM
dir=$(mktemp -d ./upgrade.XXXXXX)
file="$dir/luci-app-hako.apk"
error='"download_failed"'
uclient-fetch -q -T 30 -O "$file.sha256" "$url.sha256"
uclient-fetch -q -T 90 -O "$file" "$url"
error='"checksum_failed"'
# Use only the expected file name. Never interpret paths from a checksum file.
[ "$(awk 'NR==1 {print $1}' "$file.sha256")" = "$digest" ]
printf '%s  %s\n' "$digest" "$file" | sha256sum -c -s -
error='"invalid_package"'
apk adbdump "$file" > "$dir/info"
[ "$(sed -n 's/^  name: //p' "$dir/info")" = luci-app-hako ]
[ "$(sed -n 's/^  version: //p' "$dir/info")" = "$version-r1" ]
current=$(cat /usr/share/hako/version)
[ "$(apk version -t "$version-r1" "$current")" = '>' ]

error='"upgrade_failed"'
apk add --allow-untrusted "$file"
[ "$(cat /usr/share/hako/version)" = "$version-r1" ]
error='"restart_failed"'
/etc/init.d/rpcd reload
active=$(ubus -t 3 -S call luci.hako status 2>/dev/null | jsonfilter -e '@.version' || :)
if [ "$active" != "$version-r1" ]; then
  /etc/init.d/hako restart
fi
ubus -t 20 wait_for luci.hako
[ "$(ubus -t 12 -S call luci.hako status | jsonfilter -e '@.version')" = "$version-r1" ]
error=
