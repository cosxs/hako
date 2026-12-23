#!/bin/sh
# Disposable OpenWrt guest only. Exercise the real procd, TUN and DNS rules.
set -eu
[ "${1:-}" = --disposable ] || { echo 'requires --disposable' >&2; exit 2; }

status() { ubus -S call luci.hako apply_status; }
field() { jsonfilter -s "$state" -e "@.$1"; }
wait_phase() {
  for attempt in $(seq 1 100); do
    state=$(status)
    if [ "$(field apply_state)" = "$1" ] && [ "$(field core_pid)" != "${2:-none}" ]; then return; fi
    ucode -e 'sleep(150)'
  done
  echo "timeout waiting for $1" >&2
  exit 1
}

wait_phase applied
[ "$(field running_profile)" = default ] && [ "$(field stats.recoveries)" = 0 ] || exit 2
[ "$(field network.redirect)" = true ] && [ "$(field network.dns_port)" = 1053 ] || exit 2
generation=$(field desired_generation)
foreign_rule() { ip -4 rule "$1" pref 9006 from 192.0.2.222 lookup main; }
foreign_rule add
trap 'foreign_rule del || :' EXIT
for n in 1 2 3 4; do
  pid=$(field core_pid)
  [ "$pid" -gt 1 ] && [ "$(readlink "/proc/$pid/exe")" = /usr/libexec/hako/sing-box ] || exit 2
  tr '\0' '\n' < "/proc/$pid/cmdline" | grep -q '^/var/run/hako/run/.*/config.json$'
  kill -KILL "$pid"
  if [ "$n" -lt 4 ]; then wait_phase applied "$pid"; else wait_phase failed; fi
  echo "crash $n: $(field apply_state)"
done
[ "$(field error.code)" = restart_limit ]
[ "$(field stats.recoveries)" = 3 ]
[ "$(field running)" = false ] && [ "$(field enabled)" = true ] || exit 1
[ "$(field network.managed)" = false ]
[ ! -e /var/run/hako/network.json ]
if nft list tables | grep -Eq '^table inet (hako|sing-box)$'; then exit 1; fi
for family in -4 -6; do
  if ip "$family" rule show | grep -Eq 'lookup 2022$|uidrange 453-453 unreachable'; then exit 1; fi
done
ip -4 rule show | grep -q 'from 192.0.2.222 lookup main'
# A restarted manager still has to wait for an explicit retry.
/etc/init.d/hako restart
ubus -t 20 wait_for luci.hako
wait_phase failed
[ "$(field error.code)" = restart_limit ]
[ "$(field running)" = false ]
ubus call luci.hako apply_retry "{\"desired_generation\":$generation}" >/dev/null
wait_phase applied
[ "$(field network.managed)" = true ]
nft list table inet hako | grep -q 'redirect to :1053'
foreign_rule del
trap - EXIT
/etc/init.d/hako restart
ubus -t 20 wait_for luci.hako
wait_phase applied
if ip -4 rule show | grep -q 'from 192.0.2.222 lookup main'; then
  echo 'restored a withdrawn foreign rule' >&2
  exit 1
fi
echo 'restart limit: released DNS and policy rules, preserved other owners’ changes, retry succeeded'
