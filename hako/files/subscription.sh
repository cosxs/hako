#!/bin/sh
# Group edits and scheduled downloads share one lock and the
# same preflight checks. Keep staged credentials and downloaded files private.
umask 077
APP=${HAKO_APP:-/usr/share/hako}
. "$APP/common.sh"
LOCK="/var/lock/hako-subscription"
VERSION_FILE="$APP/version"

user_agent() {
  local sing_box hako

  sing_box=$(core_version)
  hako=$(cat "$VERSION_FILE" 2> /dev/null)
  echo "${sing_box:+sing-box/$sing_box }Hako/${hako:-unknown}"
}

# Internal command called by manage.uc, which already holds the lock.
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

if [ "$1" != due ]; then
  exec ucode "$APP/ucode/manage.uc" "$@"
fi

ucode "$APP/ucode/due.uc" "$RUN_DIR" | while read -r action profile id; do
  work=$(mktemp -d /tmp/hako-source.XXXXXX) || exit 1
  failed="$RUN_DIR/failed.$action.$profile.$id"
  if ucode "$APP/ucode/manage.uc" "$action" "$profile" "$id" "$work" > "$work/result"; then
    [ ! -e "$failed" ] || rm "$failed"
    log "updated: $profile/$id"
  else
    touch "$failed"
    log "update failed: $profile/$id, retained previous data"
  fi
  rm -r "$work"
done
