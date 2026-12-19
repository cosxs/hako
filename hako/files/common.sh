#!/bin/sh
# shellcheck disable=SC2034

CORE="/usr/bin/sing-box"
# The GitHub installer and CI use the same release as the runtime minimum.
CORE_MIN_VERSION="1.15.0-beta.3"
GENERATOR="/usr/share/hako/ucode/generate.uc"
FIREWALL="/usr/share/hako/ucode/firewall.uc"
MODE_SCRIPT="/usr/share/hako/ucode/mode.uc"
INSPECT="/usr/share/hako/ucode/inspect.uc"
SUBSCRIPTION_DIR="/etc/hako/subscriptions"
RUN_DIR="/var/run/hako"
RUN_CONFIG="$RUN_DIR/config.json"
LOG_DIR="/var/log/hako"
APP_LOG="$LOG_DIR/app.log"
CORE_LOG="$LOG_DIR/core.log"
FIREWALL_STATE="$RUN_DIR/firewall.state"
# left by earlier versions, which sent the queries of dnsmasq to sing-box
DNSMASQ_STATE="$RUN_DIR/dnsmasq.state"
RESOLVER_RULE_STATE="$RUN_DIR/resolver-rule.state"
# left by a reload that restarts sing-box with a new config, for the runner
# that stops to leave what a tun set up to the next one
RELOADING="$RUN_DIR/reloading"

log() {
  mkdir -p "$LOG_DIR"
  echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$APP_LOG"
}

core_version() {
  "$CORE" version 2> /dev/null | sed -n 's/^sing-box version //p'
}

# Normalize upstream prerelease tags to APK notation (1.15.0-beta.3 → 1.15.0_beta3).
apk_version() {
  printf '%s\n' "$1" | sed -E 's/-(alpha|beta|rc)\.([0-9]+)$/_\1\2/'
}

version_ge() {
  [ -n "$1" ] && [ -n "$2" ] || return 1
  case "$(apk version -t "$(apk_version "$1")" "$(apk_version "$2")")" in
    '>'|'=') return 0 ;;
    *) return 1 ;;
  esac
}

# rotate_logs: append each log last written before today to its dated file
# (app-YYYY-MM-DD.log, core-YYYY-MM-DD.log) and empty it, keeping the file
# open for sing-box; then clean up old dated logs.
rotate_logs() {
  local name current day today

  today=$(date +%F)
  for name in app core; do
    current="$LOG_DIR/$name.log"
    [ -s "$current" ] || continue

    day=$(date -r "$current" +%F)
    if [ "$day" != "$today" ]; then
      cat "$current" >> "$LOG_DIR/$name-$day.log" && : > "$current"
    fi
  done

  clean_logs
}

# clean_logs: when logs.auto_clean is on, remove the dated logs older than
# logs.retention_days days, today included
clean_logs() {
  local days cutoff file day

  [ "$(uci -q get hako.logs.auto_clean)" = 1 ] || return 0

  days=$(uci -q get hako.logs.retention_days)
  case "$days" in
  '' | *[!0-9]* | 0) return 0 ;;
  esac

  cutoff=$(date -d "@$(($(date +%s) - (days - 1) * 86400))" +%Y%m%d)

  for file in "$LOG_DIR"/app-*.log "$LOG_DIR"/core-*.log; do
    [ -f "$file" ] || continue

    day=${file##*/}
    day=${day#*-}
    day=$(echo "${day%.log}" | tr -d '-')

    case "$day" in
    [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9])
      if [ "$day" -lt "$cutoff" ]; then
        rm -f "$file"
      fi
      ;;
    esac
  done
}

# core_service_active: whether the service of the sing-box package, the
# official one or one built into the firmware, runs or starts at boot; it
# would then take over alongside Hako. Its init script starts sing-box
# only when sing-box.main.enabled is set as well.
core_service_active() {
  [ -x /etc/init.d/sing-box ] || return 1

  /etc/init.d/sing-box running 2> /dev/null && return 0

  /etc/init.d/sing-box enabled && [ "$(uci -q get sing-box.main.enabled)" = 1 ]
}

# core_service_off: Hako runs sing-box itself; stop and disable the
# service of the sing-box package so the two never run or take over at once
core_service_off() {
  local changed=

  [ -x /etc/init.d/sing-box ] || return 0

  if /etc/init.d/sing-box running 2> /dev/null; then
    /etc/init.d/sing-box stop 2> /dev/null
    changed=1

    # procd stops the instance after the call returns
    for i in 1 2 3 4 5 6 7 8 9 10; do
      /etc/init.d/sing-box running 2> /dev/null || break
      sleep 1
    done
  fi

  if /etc/init.d/sing-box enabled; then
    /etc/init.d/sing-box disable
    changed=1
  fi

  if [ "$(uci -q get sing-box.main.enabled)" = 1 ]; then
    uci set sing-box.main.enabled=0
    uci commit sing-box
    changed=1
  fi

  if [ -n "$changed" ]; then
    log "took over sing-box: stopped and disabled the service of its package"
  fi

  return 0
}

# set the outbound mode chosen in Hako on the running sing-box; $1 is how
# often to try, half a second apart, while sing-box is still starting
apply_mode() {
  ucode "$MODE_SCRIPT" "$RUN_CONFIG" "${1:-1}" >/dev/null 2>> "$APP_LOG"
}

# inspect <what>: what the shell needs from the config sing-box runs, read by
# inspect.uc for the functions below named the same
inspect() {
  ucode "$INSPECT" "$RUN_CONFIG" "$1" 2> /dev/null
}

# dns_inbound: the listen address and port of the dns inbound (the direct one
# tagged dns-in) of the config sing-box runs, separated by a space
dns_inbound() {
  inspect dns_inbound
}

# dnsmasq_uid: the user dnsmasq runs as, from /etc/passwd
dnsmasq_uid() {
  inspect dnsmasq_uid
}

# tproxy_port: the listen port of the (first) tproxy inbound of the config
# sing-box runs
tproxy_port() {
  inspect tproxy_port
}

# wait_for_listen <port> <pid>: wait up to about 10 seconds, a tenth of a
# second apart, until a TCP port is listened on; fails at once when process <pid>
# exits (1), or when the time is up (2)
wait_for_listen() {
  local i=0

  while [ "$i" -lt 100 ]; do
    kill -0 "$2" 2> /dev/null || return 1
    netstat -lnt 2> /dev/null | awk -v p="$1" '$4 ~ ":" p "$" { found = 1 } END { exit !found }' && return 0
    ucode -e 'sleep(100)'
    i=$((i + 1))
  done

  return 2
}

# core_localtime: sing-box (Go) takes no POSIX TZ string such as CST-8, only
# a zoneinfo name or a TZif file, and OpenWrt has no zoneinfo by default.
# Write a TZif file holding just one UTC type and the zone of /etc/TZ as its
# footer, which Go uses for all times, and print its path. Only for sing-box:
# musl reads no such file, so other programs keep their TZ.
core_localtime() {
  local tz z h file="$RUN_DIR/localtime"

  tz=$(cat /etc/TZ 2> /dev/null)
  [ -n "$tz" ] || return 1

  # version 2 header and data, all counts 0 but one type and 4 chars
  z='\000\000\000\000'
  h="TZif2\000\000\000$z$z$z$z$z$z$z\000\000\000\001\000\000\000\004$z\000\000UTC\000"
  # shellcheck disable=SC2059
  printf "$h$h\n%s\n" "$tz" > "$file" || return 1
  echo "$file"
}

# dnsmasq_down: dnsmasq is the router's resolver, which the local DNS server
# of sing-box asks, so it keeps its upstream servers; earlier versions sent
# its queries to sing-box while it ran, and what they left is removed here
dnsmasq_down() {
  local file

  [ -f "$DNSMASQ_STATE" ] || return 0

  while read -r file; do
    rm -f "$file"
  done < "$DNSMASQ_STATE"
  rm -f "$DNSMASQ_STATE"

  /etc/init.d/dnsmasq restart > /dev/null 2>&1
  log "dnsmasq uses its upstream servers again"
}

# uses_tproxy: whether the config sing-box runs has a tproxy inbound, which
# needs the firewall Hako sets up (tun sets up its own)
uses_tproxy() {
  inspect uses_tproxy
}

# uses_tun_route: whether the config sing-box runs has a tun inbound that
# sets up routes and nftables rules (auto_route)
uses_tun_route() {
  inspect uses_tun_route
}

# tun_route_params: the route table, rule priority, input and output marks
# and fallback rule priority of that tun inbound, for core_cleanup
tun_route_params() {
  inspect tun_route_params
}

# core_cleanup <table> <priority> <input mark> <output mark> <fallback>: remove
# what a tun inbound with auto_route sets up, as given by tun_route_params.
# sing-box removes it itself when it stops, but not when it crashes or is
# killed, and its nftables table then sends traffic nowhere. Only the rules
# that look like its own are removed, one by one: at priorities <priority> to
# <priority>+3 those with its marks, table, goto or nop; at <fallback> those
# looking up its table; and at priority 1 the one auto_redirect adds for its
# redirect routes, whose table number is random and in no config.
core_cleanup() {
  local table="$1" start="$2" input="$3" output="$4" fallback="$5"
  local family pref rest

  nft delete table inet sing-box 2> /dev/null

  for family in -4 -6; do
    ip "$family" rule 2> /dev/null | awk -v table="$table" -v start="$start" \
      -v input="$input" -v output="$output" -v fallback="$fallback" '
      {
        pref = $1; sub(/:$/, "", pref); pref += 0
        rest = $0; sub(/^[^:]*:[ \t]*/, "", rest)
        line = " " rest " "
        if (pref >= start && pref <= start + 3 &&
            (line ~ " fwmark (" input "|" output ")[ /]" ||
             line ~ " lookup " table " " || line ~ / goto / || line ~ / nop /) ||
            pref == fallback && line ~ " lookup " table " " ||
            pref == 1 && rest ~ /^from all lookup [0-9]+$/ && $NF !~ /^(0|253|254|255)$/)
          print pref, rest
      }' | while read -r pref rest; do
      # shellcheck disable=SC2086
      ip "$family" rule del pref "$pref" $rest 2> /dev/null
      # the table of the redirect routes is left with them
      case "$pref $rest" in
      "1 from all lookup "*) ip "$family" route flush table "${rest##* }" 2> /dev/null ;;
      esac
    done
    ip "$family" route flush table "$table" 2> /dev/null
  done

  return 0
}

# resolver_rule_up <fallback priority>: dnsmasq is the router's resolver,
# which the local DNS server of sing-box asks, so its queries to its upstream
# servers must not come back to sing-box. The tun leaves its user out of its
# nftables rules (exclude_uid, added by the generator), but with auto_redirect
# what the main table has no route for goes to the tun at the fallback
# priority, whoever sends it; the IPv6 default routes of OpenWrt are from
# source prefixes, so a query of dnsmasq, whose source address is not chosen
# yet, would. A rule just before it makes such a route unreachable for
# dnsmasq: the kernel then chooses the source address and looks the route up
# again, as when Hako does not run. What was set up is kept in a state file.
resolver_rule_up() {
  local pref="$(($1 - 1))" uid

  resolver_rule_down

  uid=$(dnsmasq_uid)
  [ -n "$uid" ] || return 0

  if ! ip -4 rule add pref "$pref" uidrange "$uid-$uid" unreachable 2>> "$APP_LOG"; then
    log "failed to keep the queries of dnsmasq out of the tun"
    return 1
  fi
  ip -6 rule add pref "$pref" uidrange "$uid-$uid" unreachable 2> /dev/null
  echo "$pref $uid" > "$RESOLVER_RULE_STATE"
}

resolver_rule_down() {
  local pref uid

  [ -f "$RESOLVER_RULE_STATE" ] || return 0

  read -r pref uid < "$RESOLVER_RULE_STATE"
  ip -4 rule del pref "$pref" uidrange "$uid-$uid" unreachable 2> /dev/null
  ip -6 rule del pref "$pref" uidrange "$uid-$uid" unreachable 2> /dev/null
  rm -f "$RESOLVER_RULE_STATE"
}

# uses_firewall: whether the config sing-box runs needs the firewall of Hako,
# for a tproxy or a dns inbound
uses_firewall() {
  uses_tproxy || [ -n "$(dns_inbound)" ]
}

# firewall_up: the rules of firewall.uc, which send DNS from the LAN to the
# dns inbound and traffic to the tproxy inbound, and for tproxy a route that
# delivers marked packets to the local host; what was set up is kept in a
# state file so it can be removed after the config changed
firewall_up() {
  local mark table priority

  firewall_down

  if ! ucode "$FIREWALL" "$RUN_CONFIG" > "$RUN_DIR/firewall.nft" 2>> "$APP_LOG" ||
     ! nft -f "$RUN_DIR/firewall.nft" 2>> "$APP_LOG"; then
    log "failed to set up the firewall"
    nft delete table inet hako 2> /dev/null
    return 1
  fi

  if ! uses_tproxy; then
    : > "$FIREWALL_STATE"
    log "firewall set up"
    return 0
  fi

  mark=$(uci -q get hako.firewall.mark)
  table=$(uci -q get hako.firewall.route_table)
  priority=$(uci -q get hako.firewall.rule_priority)

  ip -4 rule add pref "$priority" fwmark "$mark" table "$table"
  ip -4 route add local default dev lo table "$table"
  if [ "$(uci -q get hako.firewall.ipv6)" = 1 ]; then
    ip -6 rule add pref "$priority" fwmark "$mark" table "$table"
    ip -6 route add local default dev lo table "$table"
  fi
  echo "$priority $table" > "$FIREWALL_STATE"
  log "firewall set up, with tproxy"
}

firewall_down() {
  local priority table

  nft delete table inet hako 2> /dev/null
  rm -f "$RUN_DIR/firewall.nft"

  if [ -f "$FIREWALL_STATE" ]; then
    read -r priority table < "$FIREWALL_STATE"
    if [ -n "$priority" ]; then
      ip -4 rule del pref "$priority" 2> /dev/null
      ip -4 route flush table "$table" 2> /dev/null
      ip -6 rule del pref "$priority" 2> /dev/null
      ip -6 route flush table "$table" 2> /dev/null
    fi
    rm -f "$FIREWALL_STATE"
    log "firewall removed"
  fi

  return 0
}
