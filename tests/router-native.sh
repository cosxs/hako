#!/bin/sh
# Isolated storage and form integration tests. Do not reload the running service.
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
ucode "$HAKO_APP/ucode/native-migrate.uc"
file="$HAKO_ROOT/profiles/default.json"
test -s "$file"
test ! -e "$tmp/hako_default"
grep -q 'auto_detect_interface.*true' "$file"
if grep -q 'auto_detect_interface' "$HAKO_ROOT/sing-box.json"; then exit 1; fi

# Migrate existing local profiles once, leaving explicit and remote values intact.
(
  export HAKO_CONFDIR="$tmp/v10" HAKO_ROOT="$tmp/v10/data" HAKO_SAVEDIR="$tmp/v10/.uci"
  mkdir -p "$HAKO_ROOT/profiles" "$HAKO_SAVEDIR"
  cd "$HAKO_CONFDIR"
  cat >hako <<'UCI'
config hako 'main'
  option config_version '10'
  option profile 'default'
config profile 'profile_default'
  option type 'local'
config profile 'profile_explicit'
  option type 'local'
config profile 'profile_remote'
  option type 'remote'
config extension 'old_rule'
  option owner 'default'
  option key 'route_rule_12345678'
  option id 'myrule'
  option enabled '0'
  option comment 'old note'
config extension 'old_dns'
  option owner 'default'
  option key 'dns_rule_12345678'
  option id 'mydns'
  option builtin 'fakeip'
  option comment 'old DNS note'
UCI
  echo '{"route":{"auto_detect_interface":false},"log":{"level":"warn"}}' >data/sing-box.json
  echo '{"route":{"final":"Direct"}}' >data/profiles/default.json
  echo '{"route":{"auto_detect_interface":true}}' >data/profiles/explicit.json
  echo '{"route":{"final":"Remote"}}' >data/profiles/remote.json
  cp -R data before
  ucode "$HAKO_APP/ucode/native-migrate.uc"
  grep -q "config_version '11'" hako
  if grep -q 'option comment' hako; then exit 1; fi
  grep -q "option enabled '0'" hako
  grep -q "option builtin 'fakeip'" hako
  cmp before/sing-box.json data/backup-v10/sing-box.json
  cmp before/profiles/default.json data/backup-v10/default.json
  cmp before/profiles/explicit.json data/profiles/explicit.json
  cmp before/profiles/remote.json data/profiles/remote.json
  if grep -q 'auto_detect_interface' data/sing-box.json; then exit 1; fi
  grep -q 'auto_detect_interface.*false' data/profiles/default.json
  grep -q 'Direct' data/profiles/default.json
  cp data/profiles/default.json after
  ucode "$HAKO_APP/ucode/native-migrate.uc"
  cmp after data/profiles/default.json
)
echo 'ok   per-profile route interface migration and remote file preservation'
if grep -Eq '^config (dns|inbound|outbound|experimental|route|http_client|ntp|service)' "$tmp/hako"; then exit 1; fi
manage() {
  wd=$(mktemp -d "$tmp/work.XXXXXX")
  printf '%s\n' "$4" > "$wd/request"
  ucode "$HAKO_APP/ucode/manage.uc" "$1" "$2" "$3" "$wd" > "$tmp/reply" || { cat "$tmp/reply"; return 1; }
}
profile_edit() {
  owner=$1
  revision=$(ucode "$root/tests/snapshot.uc" "$owner")
  manage native "$owner" profile "{\"revision\":\"$revision\",\"ops\":$2}"
}
manage create other profile '{"title":"第二份配置"}'
test "$(jsonfilter -i "$file" -e '@.route.final')" = DIRECT
test "$(jsonfilter -i "$HAKO_ROOT/profiles/other.json" -e '@.route.final')" = DIRECT
test "$(ucode "$root/tests/snapshot.uc" default outbound DIRECT)" = direct
if profile_edit default '[{"action":"delete","id":"direct","kind":"outbound"}]' >/dev/null; then exit 1; fi
grep -q '不能修改内置出站' "$tmp/reply"
echo 'ok   new profiles select the protected DIRECT outbound by default'

# Test-only bytes, never used on a network. No interface, keys, or peer
# settings should leak into the device document or the UCI extensions.
profile_edit default '[
  {"action":"add","kind":"endpoint","id":"wg_one","value":{
    "type":"wireguard","tag":"office","private_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE=",
    "address":["10.60.0.2/32","fd00:60::2/128"],"mtu":1408,"on_demand":true,
    "udp_timeout":"330s","udp_filtering":"address_dependent","udp_nat_max":256,"bind_interface":"lo",
    "peers":[
      {"address":"192.0.2.1","port":51820,"public_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAI=",
       "persistent_keepalive_interval":25,"reserved":[0,1,255],"allowed_ips":["10.1.0.0/16"]},
      {"public_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM=","allowed_ips":["fd00:60::1/128"]}
    ]}},
  {"action":"add","kind":"outbound","id":"wg_group","value":{"type":"selector","tag":"choose","outbounds":["office","DIRECT"],"default":"office"}}
]'
test "$(ucode "$root/tests/snapshot.uc" default endpoint office)" = wg_one
test "$(jsonfilter -i "$wd/config.json" -e '@.endpoints[0].peers[1].allowed_ips[0]')" = fd00:60::1/128
if grep -q 'private_key' "$tmp/hako" "$HAKO_ROOT/sing-box.json" "$HAKO_ROOT/profiles/other.json"; then exit 1; fi
cp "$file" "$tmp/wg.json"
profile_edit default '[{"action":"set","kind":"endpoint","id":"wg_one","extra":{"enabled":false}}]'
cmp "$file" "$tmp/wg.json"
if grep -q office "$wd/config.json"; then exit 1; fi
if profile_edit default '[{"action":"add","kind":"outbound","id":"conflict","value":{"type":"direct","tag":"office"}}]' >/dev/null; then exit 1; fi
grep -q '重复的出站标签' "$tmp/reply"
cmp "$file" "$tmp/wg.json"
profile_edit default '[{"action":"set","kind":"endpoint","id":"wg_one","extra":{"enabled":true}}]'
cmp "$file" "$tmp/wg.json"
test "$(jsonfilter -i "$wd/config.json" -e '@.outbounds[@.tag="choose"].default')" = office
profile_edit default '[{"action":"set","kind":"endpoint","id":"wg_one","value":{"tag":"remote-wg"}},{"action":"add","kind":"route_rule","id":"to_wg","value":{"preferred_by":"office","action":"route","outbound":"office"}}]'
test "$(jsonfilter -i "$wd/config.json" -e '@.route.rules[4].preferred_by')" = remote-wg
test "$(jsonfilter -i "$wd/config.json" -e '@.route.rules[4].outbound')" = remote-wg
if profile_edit default '[{"action":"delete","kind":"endpoint","id":"wg_one"}]' >/dev/null; then exit 1; fi
grep -q '仍有配置引用' "$tmp/reply"
profile_edit default '[{"action":"delete","kind":"route_rule","id":"to_wg"},{"action":"delete","kind":"endpoint","id":"wg_one"}]'
if grep -q 'remote-wg' "$file" "$wd/config.json"; then exit 1; fi
profile_edit default '[{"action":"delete","kind":"outbound","id":"wg_group"}]'
echo 'ok   WireGuard endpoints, tag ownership, selector membership, rename and toggle round trip'

profile_edit default '[
  {"action":"add","kind":"endpoint","id":"ts_demo","value":{"type":"tailscale","tag":"mesh","control_url":"http://127.0.0.1:9","auth_key":"TEST_ONLY","hostname":"test-mesh","listen_port":0,"udp_timeout":"90s","ssh_server":{"enabled":false,"disable_sftp":true},"advertise_routes":["192.0.2.0/24"],"advertise_tags":["tag:router"]}},
  {"action":"add","kind":"dns_server","id":"ts_dns","value":{"type":"tailscale","tag":"mesh","endpoint":"mesh","accept_search_domain":true}},
  {"action":"add","kind":"dns_rule","id":"ts_name","value":{"preferred_by":"mesh","action":"route","server":"mesh"}},
  {"action":"add","kind":"route_rule","id":"ts_route","value":{"preferred_by":["mesh"],"action":"route","outbound":"mesh"}}
]'
test "$(jsonfilter -i "$file" -e '@.endpoints[0].state_directory')" = '/etc/hako/tailscale/default/ts_demo'
if grep -q 'TEST_ONLY' "$tmp/hako" "$HAKO_ROOT/sing-box.json"; then exit 1; fi
profile_edit default '[{"action":"set","kind":"endpoint","id":"ts_demo","value":{"tag":"remote"}},{"action":"set","kind":"dns_server","id":"ts_dns","value":{"tag":"Magic DNS"}}]'
test "$(jsonfilter -i "$wd/config.json" -e '@.dns.servers[2].endpoint')" = remote
test "$(jsonfilter -i "$wd/config.json" -e '@.dns.rules[2].preferred_by')" = 'Magic DNS'
test "$(jsonfilter -i "$wd/config.json" -e '@.route.rules[4].preferred_by[0]')" = remote
test "$(jsonfilter -i "$file" -e '@.endpoints[0].state_directory')" = '/etc/hako/tailscale/default/ts_demo'
cp "$file" "$tmp/ts.json"
if profile_edit default '[{"action":"add","kind":"dns_server","id":"bad","value":{"type":"tailscale","tag":"Bad","endpoint":"remote"}}]' >/dev/null; then exit 1; fi
grep -q '只能绑定一个' "$tmp/reply"
if profile_edit default '[{"action":"set","kind":"endpoint","id":"ts_demo","extra":{"enabled":false}}]' >/dev/null; then exit 1; fi
if profile_edit default '[{"action":"delete","kind":"endpoint","id":"ts_demo"}]' >/dev/null; then exit 1; fi
cmp "$file" "$tmp/ts.json"
manage copy meshcopy profile '{"source":"default","title":"Mesh copy"}'
test "$(jsonfilter -i "$HAKO_ROOT/profiles/meshcopy.json" -e '@.endpoints[0].state_directory')" = '/etc/hako/tailscale/meshcopy/ts_demo'
manage remove meshcopy profile '{}'
profile_edit default '[{"action":"delete","kind":"dns_rule","id":"ts_name"},{"action":"delete","kind":"route_rule","id":"ts_route"},{"action":"delete","kind":"dns_server","id":"ts_dns"},{"action":"set","kind":"endpoint","id":"ts_demo","extra":{"enabled":false}}]'
if grep -q 'TEST_ONLY' "$wd/config.json"; then exit 1; fi
grep -q 'TEST_ONLY' "$file"
profile_edit default '[{"action":"delete","kind":"endpoint","id":"ts_demo"}]'
echo 'ok   Tailscale state, copy, tags, routing, MagicDNS, reference checks and pause'
profile_edit default '[{"action":"set","id":"dns","kind":"dns","value":{"timeout":"18s"}}]'
grep -q '18s' "$file"
if grep -q '18s' "$HAKO_ROOT/profiles/other.json"; then exit 1; fi
cp "$file" "$tmp/base-profile"
cp "$HAKO_ROOT/sing-box.json" "$tmp/base-site"
manage settings default profile '{"changes":{"latency":{"timeout":"9s"},"router":{"bypass_user":["dnsmasq","qa_daemon"]}}}'
grep -q 'qa_daemon' "$tmp/hako"
cmp "$file" "$tmp/base-profile"
cmp "$HAKO_ROOT/sing-box.json" "$tmp/base-site"
cp "$tmp/hako" "$tmp/base-index"
if manage settings default profile '{"changes":{"main":{"enabled":"1"}}}' >/dev/null; then exit 1; fi
# A failure after a mixed device + profile batch must install none of it.
if profile_edit default '[
  {"kind":"log","id":"log","action":"set","value":{"timestamp":false}},
  {"kind":"route","id":"route","action":"set","value":{"unknown_route_field":42}},
  {"kind":"dns_rule","id":"manual_bad","action":"add","value":{"action":"reject"},"extra":{"enabled":false}}
]' >/dev/null; then exit 1; fi
grep -q 'unknown_route_field' "$tmp/reply"
cmp "$file" "$tmp/base-profile"
cmp "$HAKO_ROOT/sing-box.json" "$tmp/base-site"
cmp "$tmp/hako" "$tmp/base-index"
echo 'ok   plugin settings allowlist and atomic rejection of a multi-document edit'

# The original JSON editor must enforce the same built-in protections as forms.
for change in 'doc.dns.servers[1].type = "udp";' 'pop(doc.dns.servers);'; do
  arg=$(ucode -e 'const doc=json(require("fs").readfile(ARGV[0])); '"$change"' print(sprintf("%J",{content:sprintf("%J",doc)}));' "$file")
  if manage raw default profile "$arg" >/dev/null; then exit 1; fi
  grep -q '内置' "$tmp/reply"
  cmp "$file" "$tmp/base-profile"
  cmp "$tmp/hako" "$tmp/base-index"
done
echo 'ok   native DNS protections also apply to raw JSON'

# The raw device editor must not bypass the Clash API requirement.
for body in '{}' '{"experimental":{"clash_api":{}}}' '{"experimental":{"clash_api":{"external_controller":"[::1]:65536"}}}'; do
  arg=$(ucode -e 'print(sprintf("%J", {content: ARGV[0]}))' "$body")
  if manage site default profile "$arg" >/dev/null; then exit 1; fi
  grep -q external_controller "$tmp/reply"
  cmp "$HAKO_ROOT/sing-box.json" "$tmp/base-site"
  cmp "$tmp/hako" "$tmp/base-index"
done
echo 'ok   device JSON requires a valid Clash API listener'
# Native writes use the same read snapshot, preflight and commit path as rpcd.
inbound_revision() {
  ucode -e '
    import {cursor} from "uci";
    import {read_items, load_document, DEVICE_FILE} from "hako.native";
    import {inbound_snapshot} from "hako.editor";
    const items = read_items(cursor(getenv("HAKO_CONFDIR"), getenv("HAKO_SAVEDIR")), "@device", load_document(DEVICE_FILE));
    print(inbound_snapshot("default", items).revision);
  '
}
edit_inbounds() {
  manage native default profile "{\"revision\":\"$1\",\"ops\":$2}"
}
site="$HAKO_ROOT/sing-box.json"
native_edit() {
  edit_inbounds "$(inbound_revision)" "$1"
}

# Device JSON and forms must agree on listener identity and reserved labels.
site_change() {
  payload=$(ucode -e '
    import {readfile} from "fs";
    import {DEVICE_FILE, fingerprint} from "hako.native";
    const text = readfile(DEVICE_FILE), doc = json(text);
    '"$1"'
    print(sprintf("%J", {content: sprintf("%.J\n", doc), revision: fingerprint(text)}));
  ')
  manage site default profile "$payload"
}
reject_site() {
  cp "$site" "$tmp/site.old"
  cp "$tmp/hako" "$tmp/meta.old"
  if site_change "$1" > /dev/null; then echo "unexpected device write: $1"; exit 1; fi
  grep -q "$2" "$tmp/reply" || { cat "$tmp/reply"; exit 1; }
  cmp "$tmp/site.old" "$site"
  cmp "$tmp/meta.old" "$tmp/hako"
}
native_edit '[{"action":"add","kind":"inbound","id":"mixed_a","value":{"type":"mixed","tag":"A","listen":"127.0.0.1","listen_port":17890}},{"action":"add","kind":"inbound","id":"mixed_b","value":{"type":"mixed","tag":"B","listen":"127.0.0.1","listen_port":17891},"extra":{"enabled":true}}]'
site_change 'doc.inbounds[1].tag="New"; doc.inbounds=[doc.inbounds[2],doc.inbounds[0],doc.inbounds[1]];'
grep -q "option id 'mixed_a'" "$tmp/hako"
if grep -q '"New"' "$wd/config.json"; then exit 1; fi
grep -q '"B"' "$wd/config.json"
reject_site 'doc.inbounds[2].tag="Maybe"; doc.inbounds[2].listen_port=18000;' '改名'
reject_site 'doc.inbounds[0].tag="dns-in";' 'dns-in'
reject_site 'doc.inbounds[2].tag="B";' '重复'
reject_site 'splice(doc.inbounds,1,1);' 'TUN'
site_change 'push(doc.inbounds,{type:"tun",tag:"extra",address:["172.22.0.1/30"]});'
test "$(grep -c "option id 'tun'" "$tmp/hako")" -eq 1
site_change 'pop(doc.inbounds);push(doc.inbounds,{type:"tproxy",tag:"raw",listen:"127.0.0.1",listen_port:17998});'
if grep -q '"raw"' "$wd/config.json"; then exit 1; fi
site_change 'pop(doc.inbounds);push(doc.inbounds,{type:"direct",tag:"dns-in",listen:"::",listen_port:11053});'
grep -q 'redirect to :11053' "$wd/next.nft"
site_change 'pop(doc.inbounds);'
grep -q 'redirect to :1053' "$wd/next.nft"
echo 'ok   device identities, disabled listeners, protected TUN and DNS'

# References must be checked against the final state under the write lock.
remove_b='[{"action":"delete","kind":"inbound","id":"mixed_b"}]'
site_change 'doc.services=[{type:"api",listen:"127.0.0.1",listen_port:19190,detour:"B"}];'
if native_edit "$remove_b" >/dev/null; then exit 1; fi
grep -q 'API.*detour' "$tmp/reply"
reject_site 'splice(doc.inbounds,0,1);' 'API.*detour'
site_change 'delete doc.services;'
native_edit '[{"action":"set","kind":"inbound","id":"mixed_a","value":{"detour":"B"}}]'
if native_edit "$remove_b" >/dev/null; then exit 1; fi
grep -q 'New.*detour' "$tmp/reply"
native_edit '[{"action":"set","kind":"inbound","id":"mixed_a","unset":["detour"]}]'
rev=$(inbound_revision)
profile_edit default '[{"action":"add","kind":"route_rule","id":"recent","value":{"inbound":["B"],"action":"route","outbound":"DIRECT"}}]'
if edit_inbounds "$rev" "$remove_b" >/dev/null; then exit 1; fi
grep -q '路由规则' "$tmp/reply"
profile_edit default '[{"action":"delete","kind":"route_rule","id":"recent"}]'
other="$HAKO_ROOT/profiles/other.json"
cp "$other" "$tmp/other.old"
ucode -e '
  const fs=require("fs"), d=json(fs.readfile(ARGV[0]));
  push(d.dns.rules,{type:"logical",mode:"or",rules:[{inbound:"B"}],action:"reject"});
  fs.writefile(ARGV[0],sprintf("%J",d));
' "$other"
if native_edit '[{"action":"set","kind":"inbound","id":"mixed_b","value":{"tag":"C"}}]' >/dev/null; then exit 1; fi
grep -q '第二份配置.*DNS 规则' "$tmp/reply"
cp "$tmp/other.old" "$other"
native_edit '[{"action":"delete","kind":"inbound","id":"mixed_a"},{"action":"delete","kind":"inbound","id":"mixed_b"}]'
echo 'ok   device and cross-profile inbound references'

profile_edit default '[{"action":"add","kind":"rule_set","id":"only_here","value":{"type":"inline","tag":"only-here","rules":[{"ip_cidr":["192.0.2.0/24"]}]}}]'
native_edit '[{"action":"set","kind":"inbound","id":"tun","value":{"route_exclude_address_set":["only-here"]}}]'
if manage use other profile '{}' >/dev/null; then exit 1; fi
grep -q 'TUN.*route_exclude_address_set.*only-here' "$tmp/reply"
grep -q "option profile 'default'" "$tmp/hako"
native_edit '[{"action":"set","kind":"inbound","id":"tun","unset":["route_exclude_address_set"]}]'
profile_edit default '[{"action":"delete","kind":"rule_set","id":"only_here"}]'
echo 'ok   missing shared TUN rule set preserves the active profile'

native_edit '[{"action":"set","id":"tun","kind":"inbound","value":{"mtu":1420}}]'
grep -q '1420' "$HAKO_ROOT/sing-box.json"
ucode -e '
  const doc=json(require("fs").readfile(getenv("HAKO_ROOT") + "/sing-box.json"));
  if (length(doc.inbounds) != 1 || doc.inbounds[0].type != "tun") die("factory listeners");
'
native_edit '[{"action":"add","kind":"inbound","id":"tproxy_1","extra":{"enabled":false},"value":{"type":"tproxy","tag":"tproxy-in","listen":"::","listen_port":7893}}]'
for network in tcp udp ''; do
  if [ -n "$network" ]; then
    native_edit "[{\"action\":\"set\",\"kind\":\"inbound\",\"id\":\"tproxy_1\",\"value\":{\"network\":\"$network\"}}]"
  else
    native_edit '[{"action":"set","kind":"inbound","id":"tproxy_1","unset":["network"]}]'
  fi
  ucode -e '
    const fs = require("fs"), doc = json(fs.readfile(ARGV[0]));
    const proxy = filter(doc.inbounds, (i) => i.type == "tproxy")[0];
    if (ARGV[1] ? proxy.network !== ARGV[1] : exists(proxy, "network")) die("unexpected network");
  ' "$HAKO_ROOT/sing-box.json" "$network"
  if grep -q 'tproxy-in' "$wd/config.json"; then exit 1; fi
done
echo 'ok   TProxy network stored on device, omitted for both, no mode switch'
# Listener and UDP NAT share the TProxy object but edit disjoint fields.
native_edit '[{"action":"set","id":"tproxy_1","kind":"inbound","value":{"network":"udp","udp_timeout":"6m"}}]'
native_edit '[{"action":"set","id":"tproxy_1","kind":"inbound","value":{"listen":"127.0.0.1","listen_port":17993,"bind_interface":"lo","routing_mark":"0x23","reuse_addr":true,"netns":"test","tcp_fast_open":true,"tcp_multi_path":true,"disable_tcp_keep_alive":true,"tcp_keep_alive":"30s","tcp_keep_alive_interval":"10s","udp_fragment":true,"detour":"mixed-in"}}]'
ucode -e '
  const fs = require("fs");
  const doc = json(fs.readfile(getenv("HAKO_ROOT") + "/sing-box.json"));
  const t = filter(doc.inbounds, (i) => i.type == "tproxy")[0];
  if (t.listen !== "127.0.0.1" || t.listen_port !== 17993 || t.bind_interface !== "lo" ||
      t.routing_mark !== "0x23" || t.netns !== "test" || t.detour !== "mixed-in" ||
      t.tcp_keep_alive !== "30s" || t.tcp_keep_alive_interval !== "10s" ||
      t.network !== "udp" || t.udp_timeout !== "6m") die("listener fields");
  for (let k in ["reuse_addr","tcp_fast_open","tcp_multi_path","disable_tcp_keep_alive","udp_fragment"])
    if (t[k] !== true) die(k);
'
native_edit '[{"action":"set","id":"tproxy_1","kind":"inbound","unset":["bind_interface","reuse_addr","netns","tcp_fast_open","tcp_multi_path","disable_tcp_keep_alive","tcp_keep_alive","tcp_keep_alive_interval","udp_fragment","detour"],"value":{"listen":"::","listen_port":7893,"routing_mark":35}}]'
ucode -e '
  const doc = json(require("fs").readfile(getenv("HAKO_ROOT") + "/sing-box.json"));
  const t = filter(doc.inbounds, (i) => i.type == "tproxy")[0];
  if (t.routing_mark !== 35 || t.udp_timeout !== "6m" || t.network !== "udp" ||
      length(keys(t)) != 7) die("clearing listener overrides");
'
native_edit '[{"action":"set","id":"tproxy_1","kind":"inbound","unset":["network","routing_mark","udp_timeout"]}]'
echo 'ok   TProxy listener types, clearing, network and UDP NAT isolation'
native_edit '[{"action":"set","id":"tproxy_1","kind":"inbound","extra":{"enabled":true}}]'
grep -q 'tproxy-in' "$wd/config.json"
grep -q 'tun-in' "$wd/config.json"
grep -q 'dns-in' "$wd/config.json"
test -f "$wd/next.nft"
if grep -q 'tproxy' "$wd/next.nft"; then exit 1; fi
native_edit '[{"action":"set","id":"tun","kind":"inbound","extra":{"enabled":false}}]'
grep -q 'tproxy-in' "$wd/config.json"
if grep -Eq 'dns-in|tun-in|default_mark' "$wd/config.json"; then exit 1; fi
test ! -e "$wd/next.nft"
test -z "$(ucode "$HAKO_APP/ucode/inspect.uc" "$wd/config.json" firewall_listeners)"
native_edit '[{"action":"set","id":"tun","kind":"inbound","extra":{"enabled":true}},{"action":"delete","id":"tproxy_1","kind":"inbound"}]'
test -f "$wd/next.nft"
if grep -q 'tproxy-in' "$HAKO_ROOT/sing-box.json"; then exit 1; fi
echo 'ok   custom TProxy has no automatic takeover or impact on TUN'
cp "$site" "$tmp/tun-initial"
native_edit '[
  {"action":"set","kind":"inbound","id":"tun","value":{"mtu":1432,"strict_route":true,"route_exclude_address_set":["geoip-cn"],"exclude_interface":["lo"],"exclude_mac_address":["02:00:00:00:00:01"],"udp_timeout":"7m","udp_nat_max":1024}},
  {"action":"add","kind":"inbound","id":"tproxy_test","value":{"type":"tproxy","tag":"tp-test","listen":"127.0.0.1","listen_port":17895,"network":"tcp","udp_mapping":"address_dependent","udp_nat_max":42}}
]'
grep -q '02:00:00:00:00:01' "$wd/next.nft"
cp "$site" "$tmp/tun-native"
rev=$(inbound_revision)
for invalid in \
  '{"action":"set","kind":"inbound","id":"tun","value":{"mtu":"1500"}}' \
  '{"action":"set","kind":"inbound","id":"tun","value":{"tag":"renamed"}}' \
  '{"action":"set","kind":"inbound","id":"tun","unset":["address"]}' \
  '{"action":"set","kind":"inbound","id":"tun","value":{"include_interface":["br-lan"]}}' \
  '{"action":"set","kind":"inbound","id":"tun","value":{"include_mac_address":["02:00:00:00:00:02"]}}' \
  '{"action":"add","kind":"inbound","id":"tun_custom","value":{"type":"tun","tag":"extra"}}' \
  '{"action":"set","kind":"inbound","id":"tproxy_test","value":{"type":"mixed"}}' \
  '{"action":"set","kind":"inbound","id":"tproxy_test","value":{"network":"icmp"}}' \
  '{"action":"set","kind":"inbound","id":"tproxy_test","value":{"udp_nat_max":"30"}}'; do
  if edit_inbounds "$rev" "[$invalid]" >/dev/null; then exit 1; fi
done
if manage edit default profile '{"ops":[{"action":"delete","id":"tun"}]}' >/dev/null; then exit 1; fi
# A profile edit to a different device section must keep both inbound objects.
profile_edit default '[{"action":"set","id":"log","kind":"log","value":{"level":"info"}}]'
ucode -e '
  const fs = require("fs");
  const a = json(fs.readfile(ARGV[0])), b = json(fs.readfile(ARGV[1]));
  if (b.log.level != "info" || sprintf("%J", a.inbounds) != sprintf("%J", b.inbounds)) die("device edit");
  const tun = b.inbounds[0], tp = b.inbounds[1];
  if (tun.mtu !== 1432 || tun.strict_route !== true || tun.udp_nat_max !== 1024 ||
      tun.udp_timeout !== "7m" || tun.route_exclude_address_set[0] !== "geoip-cn" ||
      !tun.auto_redirect || tp.udp_nat_max !== 42 || tp.network !== "tcp") die("native types");
' "$tmp/tun-native" "$site"
profile_edit default '[{"action":"set","id":"log","kind":"log","value":{"level":"warn"}}]'
edit_inbounds "$rev" '[
  {"action":"delete","kind":"inbound","id":"tproxy_test"},
  {"action":"set","kind":"inbound","id":"tun","value":{"mtu":1420},"unset":["strict_route","route_exclude_address_set","exclude_interface","exclude_mac_address","udp_timeout","udp_nat_max"]}
]'
cmp "$tmp/tun-initial" "$site"
echo 'ok   native TUN and TProxy types, invalid patches, rule-set tags and unrelated edits'
native_edit '[{"action":"add","kind":"inbound","id":"mixed_old","extra":{"enabled":false},"value":{"type":"mixed","tag":"mixed-test","listen":"127.0.0.1","listen_port":17890,"users":[{"username":"one","password":"old"},{"username":"two","password":" p two "}]}}]'
# Simulate native fields which the Mixed form does not own.
ucode -e '
  const fs = require("fs"), doc = json(fs.readfile(ARGV[0]));
  const m = filter(doc.inbounds, (i) => i.type == "mixed")[0];
  if (length(m.users) != 2 || m.users[1].password !== " p two ") die("mixed users");
  m.tls = {enabled:false};
  m.set_system_proxy = false;
  fs.writefile(ARGV[0], sprintf("%J", doc));
' "$HAKO_ROOT/sing-box.json"
native_edit '[{"action":"set","id":"mixed_old","kind":"inbound","value":{"udp_timeout":"7m","reuse_addr":true,"bind_interface":"lo"}}]'
grep -q ' p two ' "$HAKO_ROOT/sing-box.json"
mixed_users() {
  native_edit "[{\"action\":\"set\",\"kind\":\"inbound\",\"id\":\"mixed_old\",\"value\":{\"users\":$1}}]"
}
for invalid in 'bad-json' '[null]' '[{"username":"one","password":""}]' '[{"username":"one","password":"a"},{"username":"one","password":"b"}]'; do
  if mixed_users "$invalid" >/dev/null 2>&1; then exit 1; fi
done
grep -q ' p two ' "$HAKO_ROOT/sing-box.json"
mixed_users '[{"username":"one","password":"changed"},{"username":"two","password":" p two "}]'
ucode -e '
  const doc = json(require("fs").readfile(ARGV[0]));
  const m = filter(doc.inbounds, (i) => i.type == "mixed")[0];
  if (m.users[0].password !== "changed" || m.users[1].password !== " p two " ||
      m.tls.enabled !== false || m.set_system_proxy !== false || m.udp_timeout !== "7m" ||
      m.reuse_addr !== true || m.bind_interface !== "lo") die("mixed edit");
' "$HAKO_ROOT/sing-box.json"
if grep -q ' p two ' "$tmp/hako"; then exit 1; fi
mixed_users '[{"username":"two","password":" p two "}]'
if grep -q 'changed' "$HAKO_ROOT/sing-box.json"; then exit 1; fi
native_edit '[{"action":"set","kind":"inbound","id":"mixed_old","unset":["users"]}]'
if grep -q '"users"' "$HAKO_ROOT/sing-box.json"; then exit 1; fi
native_edit '[{"action":"delete","id":"mixed_old","kind":"inbound"}]'
echo 'ok   Mixed users, listener edits, validation and preservation of native TLS'
cp "$site" "$tmp/before-native"
rev=$(inbound_revision)
edit_inbounds "$rev" '[
  {"action":"add","kind":"inbound","id":"mixed_test","value":{"type":"mixed","tag":"test-a","listen":"127.0.0.1","listen_port":17880,"reuse_addr":true,"routing_mark":0,"udp_timeout":300,"users":[{"username":"a","password":" p "},{"username":"b","password":"2"}],"tls":{"enabled":false},"set_system_proxy":false},"extra":{"enabled":false}},
  {"action":"add","kind":"inbound","id":"mixed_two","value":{"type":"mixed","tag":"test-b","listen":"127.0.0.1","listen_port":17881}}
]'
if grep -q 'test-a\|test-b' "$wd/config.json"; then exit 1; fi
if edit_inbounds "$rev" '[{"action":"delete","kind":"inbound","id":"mixed_two"}]' >/dev/null; then exit 1; fi
rev=$(inbound_revision)
edit_inbounds "$rev" '[
  {"action":"set","kind":"inbound","id":"mixed_test","value":{"listen_port":17882,"reuse_addr":false}},
  {"action":"order","kind":"inbound","ids":["mixed_two","mixed_test"]}
]'
ucode -e '
  const list = json(require("fs").readfile(ARGV[0])).inbounds;
  const m = list[2];
  if (list[0].type != "tun" || list[1].tag != "test-b" || m.tag != "test-a" ||
      m.listen_port !== 17882 || m.reuse_addr !== false || m.routing_mark !== 0 ||
      m.users[0].password !== " p " || m.users[1].username !== "b" ||
      m.udp_timeout !== 300 || m.tls.enabled !== false || m.set_system_proxy !== false)
    die("native Mixed roundtrip");
' "$site"
rev=$(inbound_revision)
cp "$site" "$tmp/native-data"
edit_inbounds "$rev" '[{"action":"set","kind":"inbound","id":"mixed_two","extra":{"enabled":true}}]'
grep -q 'test-b' "$wd/config.json"
cmp "$site" "$tmp/native-data"
if edit_inbounds "$rev" '[{"action":"delete","kind":"inbound","id":"mixed_two"}]' >/dev/null; then exit 1; fi
rev=$(inbound_revision)
for invalid in \
  '{"action":"delete","kind":"inbound","id":"tun"}' \
  '{"action":"set","kind":"inbound","id":"mixed_test","value":{"type":"tun"}}' \
  '{"action":"set","kind":"inbound","id":"mixed_test","value":{"users":"[]"}}' \
  '{"action":"set","kind":"inbound","id":"mixed_test","value":{"users":[{"username":"a","password":"1"},{"username":"a","password":"2"}]}}' \
  '{"action":"set","kind":"inbound","id":"mixed_test","value":{"listen_port":"8080"}}' \
  '{"action":"set","kind":"inbound","id":"mixed_test","extra":{"enabled":"1"}}' \
  '{"action":"set","kind":"inbound","id":"mixed_test","value":{"users":[]},"unset":["users"]}' \
  '{"action":"set","kind":"inbound","id":"mixed_two","value":{"bad_field":true}}'; do
  if edit_inbounds "$rev" "[{\"action\":\"set\",\"kind\":\"inbound\",\"id\":\"mixed_test\",\"unset\":[\"users\"]},$invalid]" >/dev/null; then exit 1; fi
  cmp "$site" "$tmp/native-data"
done
edit_inbounds "$rev" '[{"action":"set","kind":"inbound","id":"mixed_test","unset":["users","udp_timeout"]}]'
if grep -q '"users"\|"udp_timeout"' "$site"; then exit 1; fi
edit_inbounds "$(inbound_revision)" '[{"action":"delete","kind":"inbound","id":"mixed_test"},{"action":"delete","kind":"inbound","id":"mixed_two"}]'
cmp "$tmp/before-native" "$site"
echo 'ok   native Mixed edits, revision conflicts, ordering, rollback and UCI state'
manage copy copied profile '{"source":"default","title":"本地副本"}'
cmp "$file" "$HAKO_ROOT/profiles/copied.json"
manage use copied profile '{}'
grep -q '1420' "$wd/config.json"
if manage remove copied profile '{}'; then exit 1; fi
manage use default profile '{}'
manage remove copied profile '{}'
test ! -e "$HAKO_ROOT/profiles/copied.json"
echo 'ok   native storage, copy, switch, device settings'
ucode -e '
  const fs = require("fs");
  const doc = { log: { level: "debug" }, inbounds: [{ type: "mixed", listen_port: 5432 }],
    outbounds: [{ type: "direct", tag: "MyExit" }], dns: { strategy: "prefer_ipv4", disable_cache: false },
    route: { final: "MyExit", auto_detect_interface: false, rules: [] } };
  fs.writefile(ARGV[0], sprintf("%J", {title:"Imported", content: sprintf("%J", doc)}));
' "$tmp/input"
manage import native profile "$(cat "$tmp/input")"
grep -q '5432' "$HAKO_ROOT/profiles/native.json"
if grep -q '5432' "$wd/config.json"; then exit 1; fi
manage use native profile '{}'
profile_edit native '[{"action":"set","id":"dns","kind":"dns","value":{"timeout":"12s"}}]'
grep -q '5432' "$HAKO_ROOT/profiles/native.json"
grep -q 'disable_cache.*false' "$HAKO_ROOT/profiles/native.json"
grep -q 'prefer_ipv4' "$HAKO_ROOT/profiles/native.json"
grep -q 'auto_detect_interface.*false' "$wd/config.json"
profile_edit native '[{"action":"set","id":"route","kind":"route","value":{"auto_detect_interface":true,"default_interface":"lo","default_mark":"0x100"}}]'
grep -q 'auto_detect_interface.*true' "$wd/config.json"
grep -q 'default_interface.*lo' "$wd/config.json"
grep -q 'default_mark.*0x100' "$wd/config.json"
profile_edit native '[{"action":"set","id":"route","kind":"route","value":{"auto_detect_interface":false},"unset":["default_interface","default_mark"]}]'
grep -q 'auto_detect_interface.*false' "$wd/config.json"
if grep -Eq '"default_(mark|interface)"' "$wd/config.json"; then exit 1; fi
cp "$HAKO_ROOT/profiles/native.json" "$tmp/before"
if manage raw native profile '{"content":"{ \"dns\": { \"this_does_not_exist\": true } }"}'; then exit 1; fi
cmp "$tmp/before" "$HAKO_ROOT/profiles/native.json"
manage use default profile '{}'
echo 'ok   raw import, field preservation, failed check'


# Deterministic downloads, routed only through this test's private PATH.
cat >"$tmp/bin/uclient-fetch" <<'FETCH'
#!/bin/sh
while [ "$1" != -O ]; do shift; done
cp "$HAKO_CONFDIR/response.json" "$2"
FETCH
chmod +x "$tmp/bin/uclient-fetch"
echo '{"outbounds":[{"type":"socks","tag":"Example","server":"192.0.2.10","server_port":1080}]}' >"$tmp/response.json"
manage remote foreign profile '{"title":"Remote","url":"https://example.invalid/profile","interval":"24h"}'
cmp "$tmp/response.json" "$HAKO_ROOT/profiles/foreign.json"
manage use foreign profile '{}'
if grep -q 'auto_detect_interface' "$wd/config.json"; then exit 1; fi
if profile_edit foreign '[{"action":"add","kind":"ntp","id":"ntp","value":{"enabled":false}}]' >/dev/null; then exit 1; fi
grep -q '远程配置只读' "$tmp/reply"
cmp "$tmp/response.json" "$HAKO_ROOT/profiles/foreign.json"
manage use default profile '{}'
manage copy editable profile '{"title":"Local copy","source":"foreign"}'
if manage raw foreign profile '{"content":"{}"}'; then exit 1; fi
echo '{"unknown":true}' >"$tmp/response.json"
if manage refresh foreign profile '{}'; then exit 1; fi
cmp "$HAKO_ROOT/profiles/foreign.json" "$HAKO_ROOT/profiles/editable.json"
echo 'ok   remote read-only profile and invalid update'

cp "$HAKO_ROOT/profiles/foreign.json" "$tmp/response.json"
profile_edit default '[{"action":"add","id":"provider","kind":"outbound","extra":{"hidden":true,"subscription":{"enabled":true,"policy_path":"https://example.invalid/sub","update_interval":"24h"}},"value":{"type":"selector","tag":"Airport"}}]'
grep -q '"Example"' "$wd/config.json"
if grep -qE 'Example|policy_path|example.invalid|hidden' "$file"; then exit 1; fi
cp "$file" "$tmp/initial"
# No network access or cache churn while paused, including on switch/startup.
provider_cache="$HAKO_SUBSCRIPTION_DIR/default/provider.json"
cp "$provider_cache" "$tmp/paused-original"
paused_edit() {
  profile_edit default "[{\"action\":\"set\",\"kind\":\"outbound\",\"id\":\"provider\",\"extra\":{\"subscription\":{\"enabled\":$1}}}]"
}
# Any request while the cache should be reused must fail the test.
mv "$tmp/response.json" "$tmp/download-disabled"
paused_edit false
cmp "$tmp/paused-original" "$provider_cache"
if grep -qE '"(Example|Airport)"' "$wd/config.json" || grep -q provider "$wd/report"; then exit 1; fi
cmp "$tmp/initial" "$file"
echo '{"source":"provider","external_policy_name_prefix":"draft","members":{}}' >"$tmp/draft"
HAKO_GROUP_REPORT="$tmp/preview" HAKO_GROUP_DRAFT="$tmp/draft" \
  ucode "$HAKO_APP/ucode/generate.uc" >"$tmp/preview-runtime"
grep -q '"draft · Example"' "$tmp/preview"
if grep -q '"Example"' "$tmp/preview-runtime"; then exit 1; fi
grep -q "option subscription_enabled '0'" "$tmp/hako"
grep -q "option policy_path 'https://example.invalid/sub'" "$tmp/hako"
grep -q "option update_interval '24h'" "$tmp/hako"
if manage update default provider '{}' >/dev/null; then exit 1; fi
grep -q '没有启用订阅' "$tmp/reply"
manage prepare default profile '{}'
manage use default profile '{}'
if grep -q '"Example"' "$wd/config.json"; then exit 1; fi
manage copy pausedcopy profile '{"title":"Paused copy","source":"default"}'
cmp "$tmp/paused-original" "$HAKO_SUBSCRIPTION_DIR/pausedcopy/provider.json"
if grep -q '"Example"' "$wd/config.json"; then exit 1; fi
manage remove pausedcopy profile '{}'
paused_edit true
grep -q '"Example"' "$wd/config.json"
cmp "$tmp/paused-original" "$provider_cache"
# A group with static and dynamic members remains usable with its source off.
profile_edit default '[{"action":"set","id":"provider","kind":"outbound","value":{"outbounds":["DIRECT"],"default":"Example"},"extra":{"members":{"include_all_proxies":false,"include_other_group":[],"policy_regex_filter":"Example"}}}]'
paused_edit false
ucode -e '
  const c=json(require("fs").readfile(ARGV[0]));
  const g=filter(c.outbounds, x=>x.tag=="Airport")[0];
  if (join(",",g.outbounds)!="DIRECT" || g.default || length(filter(c.outbounds,x=>x.tag=="Example"))) die("wrong paused members");
' "$wd/config.json"
paused_edit true
ucode -e '
  const c=json(require("fs").readfile(ARGV[0]));
  const g=filter(c.outbounds, x=>x.tag=="Airport")[0];
  if (join(",",g.outbounds)!="DIRECT,Example" || g.default!="Example") die("wrong resumed members");
' "$wd/config.json"
profile_edit default '[{"action":"set","id":"provider","kind":"outbound","unset":["outbounds","default"],"extra":{"members":{"policy_regex_filter":""}}}]'
mv "$tmp/download-disabled" "$tmp/response.json"
cp "$file" "$tmp/initial"
# An edited URL on a paused source never reuses stale nodes on resume.
profile_edit default '[{"action":"set","id":"provider","kind":"outbound","extra":{"subscription":{"enabled":false,"policy_path":"https://example.invalid/changed","user_agent":"Example UA","external_policy_name_prefix":"X"}}}]'
grep -q "option last_update '0'" "$tmp/hako"
mv "$tmp/response.json" "$tmp/download-disabled"
if paused_edit true > /dev/null; then exit 1; fi
cmp "$tmp/paused-original" "$provider_cache"
grep -q "option subscription_enabled '0'" "$tmp/hako"
mv "$tmp/download-disabled" "$tmp/response.json"
profile_edit default '[{"action":"set","id":"provider","kind":"outbound","extra":{"subscription":{"enabled":true,"policy_path":"https://example.invalid/sub","user_agent":"","external_policy_name_prefix":""}}}]'
grep -q '"Example"' "$wd/config.json"
echo 'ok   pause, cached resume, inactive updates and subscription-only groups'
cp "$HAKO_SUBSCRIPTION_DIR/default/provider.json" "$tmp/nodes"
echo '{"outbounds":[{"type":"socks","tag":"Global","server":"192.0.2.10","server_port":1080}]}' >"$tmp/response.json"
if manage update default provider '{}'; then exit 1; fi
grep -q '「Global」重名' "$tmp/reply"
cmp "$tmp/nodes" "$HAKO_SUBSCRIPTION_DIR/default/provider.json"
cmp "$tmp/initial" "$file"
echo '{"outbounds":[{"type":"socks","tag":"Changed","server":"192.0.2.20","server_port":1080}]}' >"$tmp/response.json"
profile_edit default '[{"action":"add","kind":"route_rule","id":"pin","value":{"domain":"sample.test","outbound":"Example"}}]'
if manage update default provider '{}'; then exit 1; fi
grep -Fq 'route.rules[4].outbound' "$tmp/reply"
cmp "$tmp/nodes" "$HAKO_SUBSCRIPTION_DIR/default/provider.json"
profile_edit default '[{"action":"delete","kind":"route_rule","id":"pin"},{"action":"set","kind":"route","id":"route","value":{"final":"Example"}}]'
if manage update default provider '{}'; then exit 1; fi
grep -Fq 'route.final' "$tmp/reply"
cmp "$tmp/nodes" "$HAKO_SUBSCRIPTION_DIR/default/provider.json"
profile_edit default '[{"action":"set","kind":"route","id":"route","value":{"final":"DIRECT"}}]'
profile_edit default '[{"action":"delete","id":"provider","kind":"outbound"}]'
test ! -e "$HAKO_SUBSCRIPTION_DIR/default/provider.json"
echo 'ok   subscription overlays, collisions and cache cleanup'


# A native group retains its explicit references when one member is disabled.
profile_edit default '[{"action":"add","id":"manual","kind":"outbound","value":{"type":"socks","tag":"UserNode","server":"192.0.2.4","server_port":1080}}]'
profile_edit default '[{"action":"add","id":"closeby","kind":"outbound","value":{"type":"selector","tag":"UserGroup","outbounds":["DIRECT","UserNode"]}}]'
cp "$file" "$tmp/before-toggle"
stale=$(ucode "$root/tests/snapshot.uc" default)
profile_edit default '[{"action":"set","id":"manual","kind":"outbound","extra":{"enabled":false}}]'
cmp "$file" "$tmp/before-toggle"
grep -q '"UserNode"' "$file"
test -s "$wd/config.json"
if grep -q 'UserNode' "$wd/config.json"; then exit 1; fi
if manage native default profile "{\"revision\":\"$stale\",\"ops\":[{\"action\":\"delete\",\"kind\":\"outbound\",\"id\":\"manual\"}]}" >/dev/null; then exit 1; fi
grep -q '配置已发生变化' "$tmp/reply"
cmp "$file" "$tmp/before-toggle"
profile_edit default '[{"action":"set","id":"manual","kind":"outbound","extra":{"enabled":true}}]'
grep -q 'UserNode' "$wd/config.json"
profile_edit default '[{"action":"set","id":"manual","kind":"outbound","value":{"type":"socks","tag":"RenamedNode","server":"192.0.2.4","server_port":1080}}]'
test "$(grep -c 'RenamedNode' "$file")" = 2
profile_edit default '[{"action":"add","kind":"route_rule","id":"mine","value":{"domain_suffix":["example.com"],"outbound":"UserGroup"}}]'
if grep -q 'option comment' "$tmp/hako"; then exit 1; fi
if profile_edit default '[{"action":"delete","id":"closeby","kind":"outbound"}]'; then exit 1; fi
profile_edit default '[{"action":"set","id":"mine","kind":"route_rule","extra":{"enabled":false}}]'
grep -q 'example.com' "$file"
if grep -q 'example.com' "$wd/config.json"; then exit 1; fi
echo 'ok   disabled nodes, renamed tags and rule reference checks'

# Identical strings in different namespaces must survive an outbound rename.
# Exercise the edit transaction without installing these synthetic documents.
ucode -e '
  import { cursor } from "uci";
  import { change_profile, snapshot } from "hako.editor";
  import { read_items } from "hako.native";
  const db = cursor(getenv("HAKO_CONFDIR"), getenv("HAKO_SAVEDIR"));
  const doc = {
    outbounds: [{ type: "direct", tag: "same" }],
    http_clients: [{ tag: "client", detour: "same", headers: { detour: "same" } }],
    route: {
      final: "same",
      rule_set: [{ tag: "old-set", type: "inline", rules: [{ ip_is_private: true }] }],
      rules: [{ type: "logical", mode: "or", rules: [{ rule_set: "old-set" }], outbound: "same" }]
    },
    dns: { rules: [{ rule_set: ["old-set", "other"], action: "reject" }] }
  };
  const site = {
    inbounds: [
      { type: "mixed", tag: "same" },
      { type: "mixed", tag: "listener", detour: "same" },
      { type: "tun", tag: "tun", route_exclude_address_set: ["old-set"] }
    ],
    services: [{ type: "api", detour: "same" }]
  };
  const state = snapshot("reference_test", read_items(db, "reference_test", doc), read_items(db, "@device", site));
  function rename(kind, tag) {
    const row = filter(state.items, (s) => s.kind == kind)[0];
    return { action: "set", kind, id: row.id, value: { tag } };
  }
  const result = change_profile(db, "reference_test", doc, site, { revision: state.revision,
    ops: [rename("outbound", "new-node"), rename("rule_set", "new-set")] });
  if (!result.deviceChanged || doc.route.final != "new-node" || doc.route.rules[0].outbound != "new-node" ||
      doc.http_clients[0].detour != "new-node" || doc.http_clients[0].headers.detour != "same" ||
      site.inbounds[1].detour != "same" || site.services[0].detour != "same") die("detour namespace");
  if (doc.route.rules[0].rules[0].rule_set !== "new-set" ||
      join(",", doc.dns.rules[0].rule_set) != "new-set,other" ||
      site.inbounds[2].route_exclude_address_set[0] != "new-set") die("rule set rename");
'
echo 'ok   listener, dial and header namespaces, nested rule set references'
