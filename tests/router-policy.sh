#!/bin/sh
# Run on the OpenWrt test guest. Only temporary profiles and local caches
# are used, with no downloads or reloads of the running service.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
export HAKO_APP="$root/hako/files" HAKO_CONFDIR="$tmp" HAKO_ROOT="$tmp/data"
export HAKO_SUBSCRIPTION_DIR="$HAKO_ROOT/subscriptions" HAKO_TEMPLATE_DIR="$HAKO_APP/template" HAKO_SAVEDIR="$tmp/.uci"
mkdir -p "$tmp/.uci" "$tmp/lib" "$tmp/bin"
ln -s "$HAKO_APP/ucode" "$tmp/lib/hako"
printf '#!/bin/sh\nexec /usr/bin/ucode -L "%s/lib/*.uc" "$@"\n' "$tmp" > "$tmp/bin/ucode"
chmod +x "$tmp/bin/ucode"
export PATH="$tmp/bin:$PATH"
cp "$HAKO_APP/hako.conf" "$tmp/hako"
cp /etc/config/network /etc/config/firewall "$tmp/"
mkdir -p "$tmp/subscriptions/default"
export HAKO_SUBSCRIPTION_DIR="$tmp/subscriptions"
cp "$root/tests/cases/default/hako" "$tmp/hako"
cp "$root/tests/cases/default/hako_default" "$tmp/hako_default"
cat >> "$tmp/hako_default" <<'EOF'

config outbound 'provider'
  option type 'selector'
  option tag 'Provider'
  option hidden '1'
  option policy_path 'https://example.org/sub'
  option external_policy_name_prefix 'A'
  option policy_regex_filter 'Tokyo'
EOF
ucode "$HAKO_APP/ucode/native-migrate.uc"
file="$HAKO_ROOT/profiles/default.json"
cache="$tmp/subscriptions/default/provider.json"
cat > "$cache" <<'EOF'
{"outbounds":[
  {"type":"socks","tag":"Tokyo","server":"192.0.2.1","server_port":1080},
  {"type":"socks","tag":"Osaka","server":"192.0.2.2","server_port":1080}
]}
EOF

save_node() {
  work=$(mktemp -d "$tmp/edit.XXXXXX")
  op=add
  if grep -q "option id '$1'" "$tmp/hako"; then op=set; fi
  rev=$(ucode "$root/tests/snapshot.uc" default)
  printf '{"revision":"%s","ops":[{"action":"%s","kind":"outbound","id":"%s","value":{"type":"socks","tag":"%s","server":"192.0.2.3","server_port":1080}}]}\n' "$rev" "$op" "$1" "$2" > "$work/request"
  ucode "$HAKO_APP/ucode/manage.uc" native default profile "$work" > "$tmp/result"
}

reject_duplicate() {
  cp "$file" "$tmp/before"
  cp "$cache" "$tmp/before.json"
  if save_node "$1" "$2"; then
    echo "accepted duplicate $2" >&2
    exit 1
  fi
  grep -q '重名' "$tmp/result"
  cmp "$tmp/before" "$file"
  cmp "$tmp/before.json" "$cache"
}

# Original names remain free when a prefix is in use. A filter affects
# membership only, so even the filtered-out Osaka tag is reserved.
save_node node_1 Tokyo
save_node node_1 Tokyo
reject_duplicate node_1 'A · Tokyo'
reject_duplicate node_2 'A · Osaka'
sed -i '/external_policy_name_prefix/d' "$tmp/hako"
save_node node_1 Local
reject_duplicate node_2 Osaka
echo 'ok   node subscription tags'

# Exercise the normal download/commit path without contacting a provider.
cat > "$tmp/bin/uclient-fetch" <<'END'
#!/bin/sh
while [ "$#" -gt 1 ] && [ "$1" != '-O' ]; do shift; done
test "$1" = '-O' || exit 1
cp "$HAKO_CONFDIR/response.json" "$2"
END
chmod +x "$tmp/bin/uclient-fetch"
update() {
  work=$(mktemp -d "$tmp/update.XXXXXX")
  ucode "$HAKO_APP/ucode/manage.uc" update default provider "$work" > "$tmp/result"
}
cp "$cache" "$tmp/response.json"
rev=$(ucode "$root/tests/snapshot.uc" default)
update
grep -q '"changed": *false' "$tmp/result"
grep -q 'option last_update' "$tmp/hako"
test "$(ucode "$root/tests/snapshot.uc" default)" = "$rev"

work=$(mktemp -d "$tmp/disable.XXXXXX")
printf '{"revision":"%s","ops":[{"action":"set","kind":"outbound","id":"node_1","extra":{"enabled":false}}]}' "$rev" > "$work/request"
ucode "$HAKO_APP/ucode/manage.uc" native default profile "$work" > "$tmp/result"
test "$(ucode "$root/tests/snapshot.uc" default)" != "$rev"
sed -i 's/Osaka/Local/' "$tmp/response.json"
cp "$cache" "$tmp/before.json"
if update; then echo 'accepted disabled node name' >&2; exit 1; fi
grep -q 'Provider.*Local.*重名' "$tmp/result"
cmp "$cache" "$tmp/before.json"
sed -i 's/Local/Osaka2/' "$tmp/response.json"
update
grep -q '"changed": *true' "$tmp/result"
cmp "$cache" "$tmp/response.json"
echo 'ok   subscription revisions and disabled tags'

export HAKO_GROUP_REPORT="$tmp/report" HAKO_GROUP_DRAFT="$tmp/draft"
echo '{"source":"provider","external_policy_name_prefix":"B","members":{"policy_regex_filter":"Osaka[[:digit:]]+"}}' > "$tmp/draft"
ucode "$HAKO_APP/ucode/generate.uc" > "$tmp/runtime"
grep -q '"choices": *\[ *"B · Osaka2" *\]' "$tmp/report"
! grep -q 'B · Osaka2' "$tmp/runtime"
echo '{"source":"provider","members":{"policy_regex_filter":"^(?:Tokyo|Osaka)"}}' > "$tmp/draft"
ucode "$HAKO_APP/ucode/generate.uc" > "$tmp/runtime"
grep -q '正则表达式无效' "$tmp/report"
unset HAKO_GROUP_REPORT HAKO_GROUP_DRAFT
echo 'ok   default choices use the generator filter'

# Only a due, enabled subscription should be selected.
now=$(date +%s)
for entry in 'half 1800s 1801' 'later 30m 1700' 'manual 0 7200' 'mixed 1h30m 5401'; do
  set -- $entry
  printf "\nconfig extension 'test_%s'\n option owner 'default'\n option id '%s'\n option policy_path 'https://example.invalid'\n option last_update '%s'\n option update_interval '%s'\n" "$1" "$1" "$((now - $3))" "$2" >> "$tmp/hako"
done
test "$(ucode "$HAKO_APP/ucode/due.uc" "$tmp")" = "update default half
update default mixed"
touch "$tmp/failed.update.default.half"
test "$(ucode "$HAKO_APP/ucode/due.uc" "$tmp")" = "update default mixed"
echo 'ok   subscription intervals and failed update cooldown'
sed -i "/option id 'mixed'/a\ option subscription_enabled '0'" "$tmp/hako"
test -z "$(ucode "$HAKO_APP/ucode/due.uc" "$tmp")"
echo 'ok   disabled subscriptions are never due'
