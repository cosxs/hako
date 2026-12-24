#!/bin/sh
# Exercise the new manager on a disposable ubusd. Never signal the system
# ubusd, rpcd or procd, and never install or operate an init script here.
set -eu
umask 077
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d /tmp/hako-manager.XXXXXXXX)
socket="$tmp/bus.sock"
manager=
bus=
duplicate=
feed=

cleanup() {
  for pid in "$duplicate" "$manager" "$bus" "$feed"; do
    [ -n "$pid" ] || continue
    kill "$pid" 2>/dev/null || :
    wait "$pid" 2>/dev/null || :
  done
  rm -r "$tmp"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

mkdir "$tmp/acl" "$tmp/run"
src="$root/server"
cp -R "$src/." "$root/package/template" "$tmp/"
echo test > "$tmp/version"
ucode "$root/tests/manager-scheduler.uc"
ucode "$root/tests/manager-traffic.uc"
ucode "$root/tests/manager-updates.uc"
# Exercise the real task runner without invoking apk or changing any service.
mkdir "$tmp/jobs"
cat > "$tmp/jobs/mock.uc" <<'EOF'
import * as fs from 'fs';
const job = ARGV[1];
if (ARGV[0] == 'install') sleep(450);
fs.writefile(job + '/output', '{"ok":true}');
EOF
for name in job.123456 job.654321; do
  mkdir "$tmp/jobs/$name"
  echo '{}' > "$tmp/jobs/$name/input"
  touch -t 200001010000 "$tmp/jobs/$name"
done
ucode "$root/tests/manager-jobs.uc" "$tmp/jobs"
start_bus() {
  /sbin/ubusd -s "$socket" -A "$tmp/acl" &
  bus=$!
}
start_manager() {
  ucode "$tmp/manager.uc" "$socket" "$tmp/run" &
  manager=$!
}
call() {
  ubus -s "$socket" -t 12 -S call luci.hako "$@"
}
field() {
  jsonfilter -s "$1" -e "@.$2"
}
await_state() {
  for i in $(seq 1 160); do
    kill -0 "$manager"
    status=$(call status 2>/dev/null || :)
    if [ -n "$status" ] && [ "$(field "$status" task_state)" = "$1" ]; then
      [ "$(field "$status" pid)" = "$manager" ]
      [ "$(field "$status" version)" = test ]
      id=$(field "$status" task_id)
      task=$(call task_status "{\"task_id\":\"$id\"}")
      [ "$(field "$task" state)" = "$1" ]
      [ "$(field "$task" kind)" = startup ]
      return
    fi
    ucode -e 'sleep(100)'
  done
  echo "manager failed to reach $1: $status" >&2
  exit 1
}
stop_manager() {
  kill -TERM "$manager"
  wait "$manager"
  manager=
  [ -z "$(ubus -s "$socket" list luci.hako 2>/dev/null || :)" ]
}

# Start without a bus and allow the first connection attempt to fail.
start_manager
sleep 1
start_bus
await_state succeeded
first=$id
# The private test bus must not attach to a production core.
history=$(call traffic '{"ubus_rpc_session":"test-session"}')
printf '%s' "$history" | ucode -e '
  const data = json(require("fs").readfile("/dev/stdin"));
  if (type(data.up) != "array" || type(data.down) != "array" || length(data.up) || length(data.down))
    die("unexpected traffic history");
'
# Exercise the argument injected by uhttpd after its ACL check.
web=$(call status '{"ubus_rpc_session":"test-session"}')
[ "$(field "$web" task_id)" = "$first" ]
web_task=$(call task_status "{\"task_id\":\"$id\",\"ubus_rpc_session\":\"test-session\"}")
[ "$(field "$web_task" state)" = succeeded ]
case "$web $web_task" in *test-session*) exit 1;; esac
rc=0
call task_status '{}' || rc=$?
[ "$rc" = 2 ]
ucode "$tmp/manager.uc" "$socket" "$tmp/run" >"$tmp/duplicate.log" 2>&1 &
duplicate=$!
sleep 1
if kill -0 "$duplicate" 2>/dev/null; then exit 1; fi
if wait "$duplicate"; then exit 1; fi
duplicate=
grep -q 'Unable to publish luci.hako' "$tmp/duplicate.log"
await_state succeeded
[ "$first" = "$id" ]

kill "$bus"
wait "$bus" || :
bus=
sleep 3
start_bus
await_state succeeded
[ "$first" != "$id" ]
rc=0
call task_status "{\"task_id\":\"$first\"}" || rc=$?
[ "$rc" = 4 ]
# All destructive storage tests run against the private copy in $tmp.
. "$root/tests/manager-store.sh"
ucode "$root/tests/manager-feed.uc" "$tmp" &
feed=$!
ucode "$root/tests/manager-config.uc" "$tmp"
stop_manager

# Replace only the private worker. A zero exit without a result must fail.
echo 'exit(0);' > "$tmp/worker.uc"
start_manager
await_state failed
stop_manager

echo "import * as fs from 'fs'; if (ARGV[0] != 'snapshot') exit(1); fs.writefile('$tmp/pid', fs.readlink('/proc/self')); sleep(15000);" > "$tmp/worker.uc"
start_manager
await_state running
await_state timeout
worker=$(cat "$tmp/pid")
ucode -e 'sleep(200)'
[ ! -d "/proc/$worker" ]
stop_manager
echo "manager: late bus, startup, duplicate, reconnect, invalid task, failure, timeout and shutdown passed"
