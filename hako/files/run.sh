#!/bin/sh
# Only an auto-routed TUN needs Hako's gateway DNS and local exceptions.
# Custom listeners are started by sing-box without any host routing changes.
# A tun inbound sets up its own rules, which a crashed sing-box leaves behind;
# they are removed before sing-box starts and after it exits. With it, routing
# rules also keep excluded users out of the TUN fallback table.

. /usr/share/hako/common.sh

pid=
listeners=$(inspect firewall_listeners) || exit 1
tz=
tun_route=

# decided once: the config file may be replaced by a reload before this exits
if uses_tun_route; then
  tun_route=$(tun_route_params)
fi

stop() {
  if [ -n "$pid" ]; then
    kill "$pid" 2> /dev/null
    wait "$pid"
  fi

  cleanup
  exit 0
}

cleanup() {
  firewall_down
  # a reload restarting sing-box: the next one clears what a tun left behind
  # before it starts
  [ -f "$RELOADING" ] && return 0
  if [ -n "$tun_route" ]; then
    # shellcheck disable=SC2086
    core_cleanup $tun_route
  fi
  resolver_rule_down
}

trap stop TERM INT

# the runner of the previous config has gone
rm -f "$RELOADING"
dnsmasq_down

resolver_rule_down
if [ -n "$tun_route" ]; then
  # shellcheck disable=SC2086
  core_cleanup $tun_route
  resolver_rule_up "${tun_route##* }"
fi

# local time in the core log, for sing-box only: this shell keeps reading
# /etc/TZ itself
tz=$(core_localtime)
# shellcheck disable=SC2086
env ${tz:+TZ=$tz} "$CORE" run -c "$RUN_CONFIG" -D "$RUN_DIR" --disable-color >> "$CORE_LOG" 2>&1 &
pid=$!

if [ -n "$tun_route" ]; then
  if [ -n "$listeners" ] && ! wait_for_listen "$listeners" "$pid"; then
    log "sing-box listener timeout ($listeners), skipping firewall"
    stop
  fi
  if kill -0 "$pid" 2> /dev/null; then
    firewall_up
  fi
fi

# sing-box starts with the mode in its cache file: set the chosen one
apply_mode 20 &

wait "$pid"
status=$?

cleanup
log "sing-box exited ($status)"
exit "$status"
