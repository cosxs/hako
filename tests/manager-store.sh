# Sourced by router-manager.sh after a successful registration.
store="$tmp/run/store"
scope='{"scope":"profile","profile":"default"}'
read_view() { call config_read "$scope"; }
save() {
  call config_save "{\"scope\":\"profile\",\"profile\":\"default\",\"revision\":\"$1\",\"ops\":[
    {\"action\":\"set\",\"kind\":\"ntp\",\"id\":\"ntp\",\"value\":{\"interval\":\"$2\",\"enabled\":true,\"udp_fragment\":false}},
    {\"action\":\"set\",\"kind\":\"profile\",\"id\":\"default\",\"value\":{\"title\":\"$3\"}}]}"
}
assert_pair() {
  view=$(read_view)
  [ "$(field "$view" 'items[0].value.interval')" = "$1" ]
  [ "$(field "$view" title)" = "$2" ]
  [ "$(jsonfilter -i "$store/profiles/default.json" -e '@.ntp.interval')" = "$1" ]
  grep -Fq "option title '$2'" "$store/config/hako"
  [ "$(jsonfilter -i "$store/state.json" -e '@.revision')" = "$(field "$view" revision)" ]
}
assert_pair 30m 默认配置
rev=$(field "$view" revision)
[ "$(field "$(save "$rev" bad rejected)" error)" = invalid_field ]
[ "$(field "$(read_view)" revision)" = "$rev" ]
saved=$(save "$rev" 55m first)
[ "$(field "$saved" saved)" = true ]
assert_pair 55m first
rev2=$(field "$view" revision)
[ "$rev" != "$rev2" ]
# The queue rejects stale edits quickly. Invoke the storage worker directly
# as well, so the locked revision check is tested independently of the cache.
[ "$(field "$(save "$rev" 99m stale)" error)" = revision_conflict ]
mkdir "$tmp/stale"
for kind in profile inbound; do
  printf '{"method":"config_save","scope":"%s","revision":"%s","ops":[{"action":"set","kind":"ntp","id":"ntp","value":{"interval":"99m"}}]}' "$kind" "$rev" > "$tmp/stale/input"
  HAKO_ROOT="$store" HAKO_TEMPLATE_DIR="$tmp/template" ucode "$tmp/worker.uc" save "$tmp/stale" "$store"
  [ "$(jsonfilter -i "$tmp/stale/output" -e '@.error')" = revision_conflict ]
  [ "$(jsonfilter -i "$tmp/stale/output" -e '@.revision')" = "$rev2" ]
  [ ! -e "$tmp/stale/hako" ]
  rm "$tmp/stale/output"
done
assert_pair 55m first
[ "$(field "$(save "$rev2" 55m first)" revision)" = "$rev2" ]
[ "$(field "$(save "$rev2" 55m rename)" desired_generation)" = 2 ]
assert_pair 55m rename

# Two real clients race on one base revision. Only one commit is valid.
rev=$(field "$view" revision)
save "$rev" 56m a >"$tmp/a" & one=$!
save "$rev" 57m b >"$tmp/b" & two=$!
wait "$one"; wait "$two"
[ "$(grep -l revision_conflict "$tmp/a" "$tmp/b" | wc -l)" = 1 ]
if grep -q revision_conflict "$tmp/a"; then assert_pair 57m b; else assert_pair 56m a; fi
rev=$(field "$view" revision)
[ "$(field "$(save "$rev" 58m stable)" saved)" = true ]
assert_pair 58m stable
rev=$(field "$view" revision)
echo 'store: initialization, validation, no-op, metadata and concurrent clients passed'

# Only the temporary source copy contains fault injection. A killed worker
# never sends an acknowledgement, so check both disk and the next snapshot.
txn="$tmp/store/transaction.uc"
cp "$txn" "$tmp/original.uc"
crash_after() {
  sed "/$1/a\\
      system(['/bin/kill', '-KILL', fs.readlink('/proc/self')]);" "$tmp/original.uc" > "$txn"
  result=$(save "$rev" 59m recovered)
  [ "$(field "$result" error)" = worker_failed ]
  cp "$tmp/original.uc" "$txn"
}
crash_after 'require_ok(fs.rename(path .*next.*, path))'
assert_pair 58m stable
[ "$(field "$view" revision)" = "$rev" ]
crash_after 'replace(marker, next,'
assert_pair 59m recovered
[ "$(field "$view" revision)" != "$rev" ]
stop_manager
start_manager
await_state succeeded
assert_pair 59m recovered
echo 'store: killed before/after commit marker and manager restart passed'

# Keep a stale snapshot in flight while a newer write commits.
rev=$(field "$view" revision)
sed -i '/lock.close();/a\
    sleep(800);' "$tmp/store/profile.uc"
call config_reload "$scope" >"$tmp/old" & reader=$!
ucode -e 'sleep(220)'
[ "$(field "$(call status)" config.building)" = true ]
[ "$(field "$(save "$rev" 61m latest)" saved)" = true ]
cp "$src/store/profile.uc" "$tmp/store/profile.uc"
wait "$reader"
assert_pair 61m latest
[ "$(field "$(cat "$tmp/old")" revision)" = "$(field "$view" revision)" ]
n=$(field "$(call status)" config.builds)
read_view >/dev/null; read_view >/dev/null
[ "$(field "$(call status)" config.builds)" = "$n" ]

# A truncated result cannot replace an intact view. After the bounded retry
# fails, a fresh reload and three waiting readers should share one build.
sed -i '/const view = snapshot(db, data, active, current);/a\
    view.items = null;' "$tmp/store/profile.uc"
[ "$(field "$(call config_reload "$scope")" error)" = snapshot_invalid ]
[ "$(field "$(read_view)" error)" = snapshot_invalid ]
cp "$src/store/profile.uc" "$tmp/store/profile.uc"
sed -i '/lock.close();/a\
    sleep(500);' "$tmp/store/profile.uc"
call config_reload "$scope" >"$tmp/reload" & reload=$!
ucode -e 'sleep(130)'
read_view >"$tmp/view1" & client1=$!
read_view >"$tmp/view2" & client2=$!
read_view >"$tmp/view3" & client3=$!
wait "$reload"; wait "$client1"; wait "$client2"; wait "$client3"
for i in 1 2 3; do cmp -s "$tmp/reload" "$tmp/view$i"; done
[ "$(field "$(call status)" config.builds)" = "$((n + 1))" ]
cp "$src/store/profile.uc" "$tmp/store/profile.uc"
echo 'store: malformed snapshot rejected and concurrent reads coalesced'

# Edits outside Hako invalidate earlier versions. Preserve unrelated fields.
rev=$(field "$view" revision)
before=$(jsonfilter -i "$store/state.json" -e '@.commit_id')
sed -i 's/"61m"/"62m", "future_field": 0/' "$store/profiles/default.json"
call upstream_dns >/dev/null
[ "$before" = "$(jsonfilter -i "$store/state.json" -e '@.commit_id')" ]
[ "$(field "$(save "$rev" 63m stale)" error)" = revision_conflict ]
assert_pair 62m latest
rev=$(field "$view" revision)
[ "$(field "$(save "$rev" 64m final)" saved)" = true ]
assert_pair 64m final
[ "$(jsonfilter -i "$store/profiles/default.json" -e '@.ntp.future_field')" = 0 ]
cp "$store/profiles/default.json" "$tmp/good.json"
generation=$(field "$(call apply_status)" desired_generation)
on=$(call service_control "{\"action\":\"start\",\"desired_generation\":$generation}")
[ "$(field "$on" saved)" = true ]
generation=$(field "$on" desired_generation)
echo '{' > "$store/profiles/default.json"
[ "$(field "$(call config_reload "$scope")" error)" = document_invalid ]
[ "$(field "$(read_view)" error)" = document_invalid ]
# System queries must not open an invalid profile. Stop remains available.
call upstream_dns | grep -q '"addresses"'
call router_options | grep -q '"users"'
off=$(call service_control "{\"action\":\"stop\",\"desired_generation\":$generation}")
[ "$(field "$off" enabled)" = false ]
grep -q "option enabled '0'" "$store/config/hako"
[ "$(cat "$store/profiles/default.json")" = '{' ]
cp "$tmp/good.json" "$store/profiles/default.json"
call config_reload "$scope" >/dev/null
assert_pair 64m final
echo 'store: stale build rejection, cache hits, external edits and corrupt input passed'
