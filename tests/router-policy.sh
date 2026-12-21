#!/bin/sh
# Run on the OpenWrt test guest. Only temporary profiles and local caches
# are used, with no downloads or reloads of the running service.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
export HAKO_APP="$root/hako/files" HAKO_CONFDIR="$tmp" HAKO_SUBSCRIPTION_DIR="$tmp/subscriptions"
mkdir -p "$tmp/lib" "$tmp/subscriptions/default"
ln -s "$HAKO_APP/ucode" "$tmp/lib/hako"
cp "$HAKO_APP/hako.conf" "$tmp/hako"
cp "$HAKO_APP/template/hako_template" "$tmp/hako_default"
cat >> "$tmp/hako_default" <<'EOF'

config outbound 'provider'
  option type 'selector'
  option tag 'Provider'
  option hidden '1'
  option policy_path 'https://example.org/sub'
  option external_policy_name_prefix 'A'
  option policy_regex_filter 'Tokyo'
EOF
cache="$tmp/subscriptions/default/provider.json"
cat > "$cache" <<'EOF'
{"outbounds":[
  {"type":"socks","tag":"Tokyo","server":"192.0.2.1","server_port":1080},
  {"type":"socks","tag":"Osaka","server":"192.0.2.2","server_port":1080}
]}
EOF

save_node() {
  work=$(mktemp -d "$tmp/edit.XXXXXX")
  printf '{"type":"socks","tag":"%s","server":"192.0.2.3","server_port":"1080","password":"","headers":[]}\n' "$2" > "$work/request"
  ucode -L "$tmp/lib/*.uc" "$HAKO_APP/ucode/group.uc" node default "$1" "$work" > "$tmp/result"
}

reject_duplicate() {
  cp "$tmp/hako_default" "$tmp/before"
  cp "$cache" "$tmp/before.json"
  if save_node "$1" "$2"; then
    echo "accepted duplicate $2" >&2
    exit 1
  fi
  grep -q '重名' "$tmp/result"
  cmp "$tmp/before" "$tmp/hako_default"
  cmp "$tmp/before.json" "$cache"
}

# Original names remain free when a prefix is in use. A filter affects
# membership only, so even the filtered-out Osaka tag is reserved.
save_node node_1 Tokyo
save_node node_1 Tokyo
reject_duplicate node_1 'A · Tokyo'
reject_duplicate node_2 'A · Osaka'
sed -i '/external_policy_name_prefix/d' "$tmp/hako_default"
save_node node_1 Local
reject_duplicate node_2 Osaka
echo 'ok   node subscription tags'
