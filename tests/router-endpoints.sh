#!/bin/sh
# Only disposable files and loopback sockets. Never reload the live service.
set -eu
umask 077
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
cd "$tmp"
export HAKO_APP="$root/hako/files" HAKO_CONFDIR="$tmp" HAKO_ROOT="$tmp/data" HAKO_SAVEDIR="$tmp/delta"
export HAKO_SUBSCRIPTION_DIR="$HAKO_ROOT/subscriptions" HAKO_TEMPLATE_DIR="$HAKO_APP/template" HAKO_RUN_DIR="$tmp"
mkdir bin lib delta cli
ln -s "$HAKO_APP/ucode" lib/hako
printf '#!/bin/sh\nexec /usr/bin/ucode -L "%s/lib/*.uc" "$@"\n' "$tmp" >bin/ucode
cat >bin/uclient-fetch <<'END'
#!/bin/sh
while [ "$1" != -O ]; do shift; done
cp "$HAKO_CONFDIR/response.json" "$2"
END
chmod +x bin/*
export PATH="$tmp/bin:$PATH"
cp "$HAKO_APP/hako.conf" hako
cp /etc/config/network /etc/config/firewall .
ucode "$HAKO_APP/ucode/native-migrate.uc"
file=data/profiles/default.json
manage() {
  wd=$(mktemp -d "$tmp/write.XXXXXX")
  printf '%s' "$3" > "$wd/request"
  ucode "$HAKO_APP/ucode/manage.uc" "$1" "$2" "${4:-profile}" "$wd" >reply || { cat reply; return 1; }
}
edit() {
  revision=$(ucode "$root/tests/snapshot.uc" default)
  manage native default "{\"ops\":$1,\"revision\":\"$revision\"}"
}
raw() {
  request=$(ucode -e 'import {readfile} from "fs"; const doc=json(readfile(ARGV[0]));
    '"$1"'
    print(sprintf("%J", {content:sprintf("%J", doc)}));' "$file")
  manage raw default "$request"
}
reject() {
  cp "$file" before
  cp hako index
  if "$@" >/dev/null; then echo "unexpected success: $1"; exit 1; fi
  cmp before "$file"
  cmp index hako
}
edit '[
 {"kind":"endpoint","action":"add","id":"mesh","value":{"type":"tailscale","tag":"mesh","control_url":"http://127.0.0.1:9"},"extra":{"enabled":false}},
 {"kind":"endpoint","action":"add","id":"wg","value":{"type":"wireguard","tag":"wg","private_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE=","address":"10.60.0.2/32","peers":[{"public_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAI=","allowed_ips":["10.1.0.0/16"]}]}}
]'
raw 'doc.endpoints[0].tag="home"; doc.endpoints=[doc.endpoints[1],doc.endpoints[0]];'
test "$(ucode "$root/tests/snapshot.uc" default endpoint home)" = mesh
if grep -q '"home"' "$wd/config.json"; then exit 1; fi
manage copy second '{"title":"Second","source":"default"}'
test "$(jsonfilter -i data/profiles/second.json -e '@.endpoints[1].state_directory')" = /etc/hako/tailscale/second/mesh
edit '[{"kind":"endpoint","id":"mesh","action":"set","extra":{"enabled":true}},
 {"kind":"route_rule","action":"add","id":"via","value":{"inbound":["wg"],"preferred_by":["home"],"outbound":"home"}},
 {"kind":"dns_server","action":"add","id":"dns_mesh","value":{"type":"tailscale","tag":"Magic","endpoint":"home"}}]'
raw 'doc.endpoints[1].tag="office";doc.endpoints[0].tag="wg-new";'
test "$(jsonfilter -i "$file" -e '@.dns.servers[2].endpoint')" = office
test "$(jsonfilter -i "$file" -e '@.route.rules[4].outbound')" = office
test "$(jsonfilter -i "$file" -e '@.route.rules[4].inbound[0]')" = wg-new
echo 'ok   raw endpoint rename, reordering, references, disabled state and clone isolation'
reject raw 'doc.endpoints[0].tag="ambiguous";doc.endpoints[0].listen_port=9001;'
grep -q '单独改名' reply
reject raw 'push(doc.endpoints,{type:"tailscale",tag:"alias",state_directory:"/etc//hako/tailscale/default/sub/.././mesh/"});'
grep -q state_directory reply
reject edit '[{"kind":"endpoint","id":"dup","action":"add","value":{"type":"tailscale","tag":"dup","state_directory":"/etc/hako/tailscale/default/./mesh"}}]'
grep -q state_directory reply
echo 'ok   equivalent state directories rejected in both editors'

add_inbound() {
  rev=$(ucode -e 'import {cursor} from "uci";import {inbound_snapshot} from "hako.editor";
    import {load_document,read_items,DEVICE_FILE} from "hako.native";
    print(inbound_snapshot("default",read_items(cursor(getenv("HAKO_CONFDIR"),getenv("HAKO_SAVEDIR")),"@device",load_document(DEVICE_FILE))).revision);')
  manage native default "{\"revision\":\"$rev\",\"ops\":[{\"action\":\"add\",\"kind\":\"inbound\",\"id\":\"mixed_review\",\"value\":{\"tag\":\"$1\",\"type\":\"mixed\",\"listen\":\"127.0.0.1\",\"listen_port\":19999}}]}"
}
reject add_inbound office
grep -q '端点' reply
reject add_inbound home
grep -q '端点' reply
reject raw 'doc.endpoints[1].tag="tun-in";'
grep -q '入站' reply
echo 'ok   inbound collisions including inactive profiles and reserved labels'

ucode -e '
  import {listen} from "socket"; import {readfile,writefile} from "fs";
  const sk=listen("127.0.0.1","0");
  const doc=json(readfile(ARGV[0]));
  doc.services=[{type:"api",listen:"127.0.0.1",listen_port:sk.sockname().port}];
  writefile("config.json",sprintf("%J",doc));
  if(system(["ucode",getenv("HAKO_APP")+"/ucode/tailscale.uc","reauthenticate","default","mesh",getenv("HAKO_RUN_DIR")+"/cli"],6000)) die("reauth command");
  sk.close();
' "$file" >auth.json
grep -q '超时' auth.json
if grep -q 'pending' auth.json; then exit 1; fi
echo 'ok   non-responsive API never reports pending login'

echo '{"endpoints":[{"type":"tailscale","tag":"TS","auth_key":"test-only","control_url":"http://127.0.0.1:9"},{"type":"wireguard","tag":"WG","private_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE=","address":"10.10.0.1/32","peers":[{"public_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAI=","allowed_ips":["10.1.0.0/16"]}]}]}' >response.json
edit '[{"action":"add","id":"provider","kind":"outbound","extra":{"subscription":{"enabled":true,"external_policy_name_prefix":"Lab","policy_path":"https://example.invalid/sub","update_interval":"24h"}},"value":{"type":"selector","tag":"Airport"}}]'
test "$(jsonfilter -i "$wd/report" -e '@.nodes.provider[0].endpoint')" = tailscale
test "$(jsonfilter -i "$wd/report" -e '@.nodes.provider[1].endpoint')" = wireguard
if grep -Eq 'test-only|private_key' "$wd/report"; then exit 1; fi
ucode -e '
  import {cursor} from "uci";
  import {read_items,load_document,cached_endpoints} from "hako.native";
  const data=read_items(cursor(getenv("HAKO_CONFDIR"),getenv("HAKO_SAVEDIR")), "default", load_document(ARGV[0]));
  const refs=cached_endpoints("default",data);
  if (length(refs) != 2 || refs[0].tag != "Lab · TS" || refs[1].type != "wireguard" ||
      refs[0].source != "provider" || length(keys(refs[0])) != 3 || length(keys(refs[1])) != 3)
    die("subscription metadata");
' "$file"
reject add_inbound 'Lab · WG'
edit '[{"action":"add","kind":"dns_server","id":"ms","value":{"type":"tailscale","tag":"Sub DNS","endpoint":"Lab · TS"}},
 {"action":"add","kind":"route_rule","id":"pr","value":{"preferred_by":["Lab · WG"],"outbound":"Lab · WG"}}]'
cp data/subscriptions/default/provider.json prev
echo '{"outbounds":[{"type":"direct","tag":"D"},{"type":"socks","server":"192.0.2.1","server_port":1234,"tag":"WG"}]}' >response.json
if manage update default '{}' provider >/dev/null; then exit 1; fi
cmp prev data/subscriptions/default/provider.json
echo 'ok   staged and cached subscription endpoints, prefixes and update rollback'

# An ordinary outbound with the same tag cannot source inbound traffic.
edit '[{"kind":"route_rule","action":"delete","id":"pr"},{"kind":"dns_server","action":"delete","id":"ms"},
 {"kind":"route_rule","action":"add","id":"incoming","value":{"type":"logical","mode":"or","rules":[{"inbound":["Lab · WG"]}],"action":"route","outbound":"DIRECT"}}]'
if manage update default '{}' provider >/dev/null; then exit 1; fi
grep -q 'inbound' reply
cmp prev data/subscriptions/default/provider.json
edit '[{"kind":"route_rule","action":"delete","id":"incoming"}]'
manage update default '{}' provider
cmp response.json data/subscriptions/default/provider.json
echo 'ok   incoming endpoint references survive a failed update until the rule is removed'
