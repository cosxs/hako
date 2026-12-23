#!/bin/sh
CORE="/usr/libexec/hako/sing-box"
# The GitHub installer and CI use the same release as the runtime minimum.
CORE_MIN_VERSION="1.15.0-beta.5"
RUN_DIR="/var/run/hako"
LOG_DIR="/var/log/hako"
APP_LOG="$LOG_DIR/app.log"
CORE_LOG="$LOG_DIR/core.log"

log() {
  mkdir -p "$LOG_DIR"
  echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$APP_LOG"
}

core_version() {
  "$CORE" version 2> /dev/null | sed -n 's/^sing-box version //p'
}

# Normalize upstream prerelease tags to APK notation (1.15.0-beta.5 → 1.15.0_beta3).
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
