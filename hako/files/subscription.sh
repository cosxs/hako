#!/bin/sh
# Group edits and scheduled downloads share one lock and the
# same preflight checks. Keep staged credentials and downloaded files private.
umask 077
APP=${HAKO_APP:-/usr/share/hako}
. "$APP/common.sh"
LOCK="/var/lock/hako-subscription"
VERSION_FILE="$APP/version"
DUE_SLACK=300

# duration_seconds <value>: a sing-box duration made of s, m, h and d parts
# ("24h", "1h30m") in seconds; "0" is 0, anything else fails
duration_seconds() {
  [ "$1" = 0 ] && { echo 0; return 0; }

  echo "$1" | awk '{
    s = $0; total = 0
    while (match(s, /^[0-9]+[smhd]/)) {
      n = substr(s, 1, RLENGTH - 1); u = substr(s, RLENGTH, 1)
      total += n * (u == "s" ? 1 : u == "m" ? 60 : u == "h" ? 3600 : 86400)
      s = substr(s, RLENGTH + 1)
    }
    if (s != "" || $0 == "") exit 1
    print total
  }'
}

user_agent() {
  local sing_box hako

  sing_box=$(core_version)
  hako=$(cat "$VERSION_FILE" 2> /dev/null)
  echo "${sing_box:+sing-box/$sing_box }Hako/${hako:-unknown}"
}

# Internal command called by group.uc, which already holds the lock.
if [ "$1" = fetch ]; then
  agent=$(cat "$2/agent")
  [ -n "$agent" ] || agent=$(user_agent)
  exec uclient-fetch -T "${FETCH_TIMEOUT:-30}" -O "$2/sources/$3.json" \
    --user-agent "$agent" "$(cat "$2/url")" > "$2/fetch.log" 2>&1
fi

mkdir -p "${LOCK%/*}"
exec 9>"$LOCK"
if ! flock -n 9; then
  echo '{"result":false,"error":"另一个更新正在进行，请稍后再试"}'
  exit 1
fi

# rpcd owns and removes its temporary directory. The cron path creates one
# per group and reloads the active profile at most once.
if [ "$1" != due ]; then
  exec ucode "$APP/ucode/group.uc" "$@"
fi

due_one() {
  local pkg="hako_$1" interval seconds last temp
  [ "$(uci -q get "$pkg.$2.enabled")" != 0 ] || return 0
  [ -n "$(uci -q get "$pkg.$2.policy_path")" ] || return 0
  interval=$(uci -q get "$pkg.$2.update_interval")
  seconds=$(duration_seconds "${interval:-24h}") || return 0
  [ "$seconds" -gt 0 ] || return 0
  last=$(uci -q get "$pkg.$2.last_update")
  case "$last" in '' | *[!0-9]*) last=0 ;; esac
  [ $(($(date +%s) - last + DUE_SLACK)) -ge "$seconds" ] || return 0

  temp=$(mktemp -d /tmp/hako-source.XXXXXX) || return 1
  if ucode "$APP/ucode/group.uc" update "$1" "$2" "$temp" > "$temp/result"; then
    if grep -q '"changed": *true' "$temp/result"; then
      log "group: $1/$2 updated"
      [ "$1" != "$current" ] || changed=1
    fi
  else
    log "group: $1/$2 update failed, retained previous data"
    uci set "$pkg.$2.last_error=更新失败，已保留上次下载"
    uci commit "$pkg"
  fi
  rm -r "$temp"
}

current=$(uci -q get hako.main.profile)
current=${current:-default}
changed=
for file in /etc/config/hako_*; do
  [ -f "$file" ] || continue
  profile=${file#/etc/config/hako_}
  case "$profile" in '' | *[!a-z0-9_]*) continue ;; esac
  for id in $(uci -q -X show "hako_$profile" |
    sed -n "s/^hako_$profile\.\([A-Za-z0-9_]*\)\.policy_path=.*/\1/p"); do
    due_one "$profile" "$id"
  done
done
if [ -n "$changed" ] && /etc/init.d/hako running; then
  /etc/init.d/hako reload 9>&-
fi
