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
