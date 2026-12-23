#!/bin/sh
# Runs real service and application tests on a disposable OpenWrt guest.
# Usage: tests/router-soak.sh --disposable [seconds]
set -eu
[ "$1" = --disposable ] || exit 2
duration=${2:-86400}
case "$duration" in ''|*[!0-9]*|0) exit 2 ;; esac
cd "$(dirname "$0")"
umask 077
started=$(date +%s)
deadline=$((started + duration))
rounds=0
rpc() { ubus -t 12 -S call luci.hako "$@"; }
check() {
  state=$(rpc apply_status)
  echo "$state" | ucode -e '
    const v = json(require("fs").readfile("/dev/stdin"));
    if (!v.running || v.apply_state != "applied" || !v.network.managed || v.network.error ||
        v.desired_generation !== v.applied_generation || v.running_profile != "default") die("unhealthy");
  '
  [ "$(readlink "/proc/$(jsonfilter -s "$state" -e '@.core_pid')/exe")" = /usr/libexec/hako/sing-box ]
  nslookup -type=A soak.hako.test 127.0.0.1 | grep -q 'Address: 198.18.'
}
sample() {
  pid=$(rpc status | jsonfilter -e '@.pid')
  rss=$(awk '/VmRSS/ {print $2}' /proc/"$pid"/status)
  fds=$(ls /proc/"$pid"/fd | wc -l)
  jobs=$(find /var/run/hako -maxdepth 1 -name 'job.*' | wc -l)
  echo "SOAK round=$rounds seconds=$(($(date +%s) - started)) rss_kib=$rss fds=$fds jobs=$jobs"
}
[ "$(uci -q get hako.logs.retention_days)" = 7 ]
check
sample
while [ "$(date +%s)" -lt "$deadline" ]; do
  ucode -e '
    const b = require("ubus").connect(null, 12);
    for (let days in ["8", "7"]) {
      let view = b.call("luci.hako", "config_read", {scope:"profile"});
      if (!view?.revision || type(view.items) != "array" || !length(view.items)) die("snapshot");
      const r = b.call("luci.hako","config_save", {
        scope:"settings", revision:view.revision, changes:{logs:{retention_days:days}}
      });
      if (!r?.saved || r.revision == view.revision) die("commit");
      for (let i = 0; i < 10; i++) {
        const seen = b.call("luci.hako", "config_read", {scope:"profile"});
        if (seen?.revision !== r.revision || seen.settings.logs.retention_days !== days ||
            length(seen.items) != length(view.items)) die("lost update");
      }
    }
  '
  rounds=$((rounds + 1))
  # Exercise cancellation, invalid candidates, switching and rollback.
  if [ $((rounds % 20)) = 0 ]; then
    ucode router-apply.uc --disposable
    ubus call service signal '{"name":"hako","instance":"manager","signal":15}' >/dev/null
    sleep 3
    ubus -t 12 wait_for luci.hako
    n=0
    while [ "$(rpc apply_status | jsonfilter -e '@.apply_state')" != applied ]; do
      n=$((n + 1))
      [ "$n" -lt 25 ] || exit 1
      sleep 1
    done
  fi
  check
  sample
  remain=$((deadline - $(date +%s)))
  [ "$remain" -gt 0 ] || break
  if [ "$remain" -gt 60 ]; then remain=60; fi
  sleep "$remain"
done
check
echo "SOAK passed rounds=$rounds seconds=$(($(date +%s) - started))"
