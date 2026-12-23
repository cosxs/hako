#!/bin/sh
set -eu
umask 077
. /usr/share/hako/common.sh
test ! -f "$RUN_DIR/stopping"
mkdir -p "$LOG_DIR"
tz=$(core_localtime) && export TZ="$tz"
exec "$CORE" "$@" >>"$CORE_LOG" 2>&1
