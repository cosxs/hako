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
if grep -Eq '^config (dns|inbound|outbound|experimental|route|http_client|ntp|service)' "$tmp/hako"; then exit 1; fi
manage() {
  wd=$(mktemp -d "$tmp/work.XXXXXX")
  printf '%s\n' "$4" > "$wd/request"
  ucode "$HAKO_APP/ucode/manage.uc" "$1" "$2" "$3" "$wd" > "$tmp/reply" || { cat "$tmp/reply"; return 1; }
}
manage create other profile '{"title":"第二份配置"}'
manage edit default profile '{"ops":[{"action":"set","id":"dns","values":{"timeout":"18s"}}]}'
grep -q '18s' "$file"
if grep -q '18s' "$HAKO_ROOT/profiles/other.json"; then exit 1; fi
manage edit default profile '{"ops":[{"action":"set","id":"tun","values":{"mtu":"1420"}}]}'
grep -q '1420' "$HAKO_ROOT/sing-box.json"
ucode -e '
  const doc=json(require("fs").readfile(getenv("HAKO_ROOT") + "/sing-box.json"));
  if (length(doc.inbounds) != 1 || doc.inbounds[0].type != "tun") die("factory listeners");
'
manage edit default profile '{"ops":[{"action":"add","kind":"inbound","id":"custom_1","values":{"type":"tproxy","tag":"tproxy-in","enabled":"0","listen":"::","listen_port":"7893"}}]}'
for network in tcp udp ''; do
  manage edit default profile "{\"ops\":[{\"action\":\"set\",\"id\":\"custom_1\",\"values\":{\"network\":\"$network\"}}]}"
  ucode -e '
    const fs = require("fs"), doc = json(fs.readfile(ARGV[0]));
    const proxy = filter(doc.inbounds, (i) => i.type == "tproxy")[0];
    if (ARGV[1] ? proxy.network !== ARGV[1] : exists(proxy, "network")) die("unexpected network");
  ' "$HAKO_ROOT/sing-box.json" "$network"
  if grep -q 'tproxy-in' "$wd/config.json"; then exit 1; fi
done
echo 'ok   TProxy network stored on device, omitted for both, no mode switch'
# Listener and UDP NAT share the TProxy object but edit disjoint fields.
manage edit default profile '{"ops":[{"action":"set","id":"custom_1","values":{"network":"udp","udp_timeout":"6m"}}]}'
manage edit default profile '{"ops":[{"action":"set","id":"custom_1","values":{"listen":"127.0.0.1","listen_port":"17993","bind_interface":"lo","routing_mark":"0x23","reuse_addr":"1","netns":"test","tcp_fast_open":"1","tcp_multi_path":"1","disable_tcp_keep_alive":"1","tcp_keep_alive":"30s","tcp_keep_alive_interval":"10s","udp_fragment":"1","detour":"mixed-in"}}]}'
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
manage edit default profile '{"ops":[{"action":"set","id":"custom_1","values":{"listen":"::","listen_port":"7893","bind_interface":"","routing_mark":"35","reuse_addr":"","netns":"","tcp_fast_open":"","tcp_multi_path":"","disable_tcp_keep_alive":"","tcp_keep_alive":"","tcp_keep_alive_interval":"","udp_fragment":"","detour":""}}]}'
ucode -e '
  const doc = json(require("fs").readfile(getenv("HAKO_ROOT") + "/sing-box.json"));
  const t = filter(doc.inbounds, (i) => i.type == "tproxy")[0];
  if (t.routing_mark !== 35 || t.udp_timeout !== "6m" || t.network !== "udp" ||
      length(keys(t)) != 7) die("clearing listener overrides");
'
manage edit default profile '{"ops":[{"action":"set","id":"custom_1","values":{"network":"","routing_mark":"","udp_timeout":""}}]}'
echo 'ok   TProxy listener types, clearing, network and UDP NAT isolation'
manage edit default profile '{"ops":[{"action":"set","id":"custom_1","values":{"enabled":"1"}}]}'
grep -q 'tproxy-in' "$wd/config.json"
grep -q 'tun-in' "$wd/config.json"
grep -q 'dns-in' "$wd/config.json"
test -f "$wd/next.nft"
if grep -q 'tproxy' "$wd/next.nft"; then exit 1; fi
manage edit default profile '{"ops":[{"action":"set","id":"tun","values":{"enabled":"0"}}]}'
grep -q 'tproxy-in' "$wd/config.json"
if grep -Eq 'dns-in|tun-in|default_mark' "$wd/config.json"; then exit 1; fi
test ! -e "$wd/next.nft"
test -z "$(ucode "$HAKO_APP/ucode/inspect.uc" "$wd/config.json" firewall_listeners)"
manage edit default profile '{"ops":[{"action":"set","id":"tun","values":{"enabled":"1"}},{"action":"delete","id":"custom_1"}]}'
test -f "$wd/next.nft"
if grep -q 'tproxy-in' "$HAKO_ROOT/sing-box.json"; then exit 1; fi
echo 'ok   custom TProxy has no automatic takeover or impact on TUN'
manage edit default profile '{"ops":[{"action":"add","kind":"inbound","id":"custom_mixed","values":{"type":"mixed","tag":"mixed-test","enabled":"0","listen":"127.0.0.1","listen_port":"17890","users":"[{\"username\":\"one\",\"password\":\"old\"},{\"username\":\"two\",\"password\":\" p two \"}]"}}]}'
# Simulate native fields which the Mixed form does not own.
ucode -e '
  const fs = require("fs"), doc = json(fs.readfile(ARGV[0]));
  const m = filter(doc.inbounds, (i) => i.type == "mixed")[0];
  if (length(m.users) != 2 || m.users[1].password !== " p two ") die("mixed users");
  m.tls = {enabled:false};
  m.set_system_proxy = false;
  fs.writefile(ARGV[0], sprintf("%J", doc));
' "$HAKO_ROOT/sing-box.json"
manage edit default profile '{"ops":[{"action":"set","id":"custom_mixed","values":{"udp_timeout":"7m","reuse_addr":"1","bind_interface":"lo"}}]}'
grep -q ' p two ' "$HAKO_ROOT/sing-box.json"
mixed_users() {
  manage edit default profile "$(ucode -e 'print(sprintf("%J",{ops:[{action:"set",id:"custom_mixed",values:{users:ARGV[0]}}]}));' "$1")"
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
mixed_users ''
if grep -q '"users"' "$HAKO_ROOT/sing-box.json"; then exit 1; fi
manage edit default profile '{"ops":[{"action":"delete","id":"custom_mixed"}]}'
echo 'ok   Mixed users, listener edits, validation and preservation of native TLS'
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
manage edit native profile '{"ops":[{"action":"set","id":"dns","values":{"timeout":"12s"}}]}'
grep -q '5432' "$HAKO_ROOT/profiles/native.json"
grep -q 'disable_cache.*false' "$HAKO_ROOT/profiles/native.json"
grep -q 'prefer_ipv4' "$HAKO_ROOT/profiles/native.json"
grep -q 'auto_detect_interface.*true' "$wd/config.json"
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
manage copy editable profile '{"title":"Local copy","source":"foreign"}'
if manage raw foreign profile '{"content":"{}"}'; then exit 1; fi
echo '{"unknown":true}' >"$tmp/response.json"
if manage refresh foreign profile '{}'; then exit 1; fi
cmp "$HAKO_ROOT/profiles/foreign.json" "$HAKO_ROOT/profiles/editable.json"
echo 'ok   remote read-only profile and invalid update'

cp "$HAKO_ROOT/profiles/foreign.json" "$tmp/response.json"
manage save default provider '{"type":"selector","tag":"Airport","hidden":"1","policy_path":"https://example.invalid/sub","update_interval":"24h"}'
grep -q '"Example"' "$wd/config.json"
if grep -qE 'Example|policy_path|example.invalid|hidden' "$file"; then exit 1; fi
cp "$file" "$tmp/initial"
cp "$HAKO_SUBSCRIPTION_DIR/default/provider.json" "$tmp/nodes"
echo '{"outbounds":[{"type":"socks","tag":"Proxy","server":"192.0.2.10","server_port":1080}]}' >"$tmp/response.json"
if manage update default provider '{}'; then exit 1; fi
cmp "$tmp/nodes" "$HAKO_SUBSCRIPTION_DIR/default/provider.json"
cmp "$tmp/initial" "$file"
manage delete default provider '{}'
test ! -e "$HAKO_SUBSCRIPTION_DIR/default/provider.json"
echo 'ok   subscription overlays, collisions and cache cleanup'


# A native group retains its explicit references when one member is disabled.
manage node default manual '{"type":"socks","tag":"UserNode","server":"192.0.2.4","server_port":"1080"}'
manage save default closeby '{"type":"selector","tag":"UserGroup","outbounds":["direct","manual"]}'
manage edit default profile '{"ops":[{"action":"set","id":"manual","values":{"enabled":"0"}}]}'
grep -q '"UserNode"' "$file"
if grep -q 'UserNode' "$wd/config.json"; then exit 1; fi
manage edit default profile '{"ops":[{"action":"set","id":"manual","values":{"enabled":"1"}}]}'
grep -q 'UserNode' "$wd/config.json"
manage node default manual '{"type":"socks","tag":"RenamedNode","server":"192.0.2.4","server_port":"1080"}'
test "$(grep -c 'RenamedNode' "$file")" = 2
manage edit default profile '{"ops":[{"action":"add","kind":"route_rule","id":"mine","values":{"domain_suffix":["example.com"],"outbound":"closeby","comment":"Example Rule"}}]}'
grep -q 'Example Rule' "$tmp/hako"
if grep -q 'Example Rule' "$file"; then exit 1; fi
if manage delete default closeby '{}'; then exit 1; fi
manage edit default profile '{"ops":[{"action":"set","id":"mine","values":{"enabled":"0"}}]}'
grep -q 'example.com' "$file"
if grep -q 'example.com' "$wd/config.json"; then exit 1; fi
echo 'ok   disabled nodes, renamed tags, rule notes and reference checks'

# Identical strings in different namespaces must survive an outbound rename.
# Exercise the edit transaction without installing these synthetic documents.
ucode -e '
  import { cursor } from "uci";
  import { change, snapshot } from "hako.editor";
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
  const rows = snapshot(db, "reference_test", doc, site).rows;
  function rename(kind, tag) {
    const row = filter(rows, (s) => s[".type"] == kind)[0];
    return { action: "set", id: row[".name"], values: { tag } };
  }
  const result = change(db, "reference_test", doc, site, [rename("outbound", "new-node"), rename("rule_set", "new-set")]);
  if (!result.deviceChanged || doc.route.final != "new-node" || doc.route.rules[0].outbound != "new-node" ||
      doc.http_clients[0].detour != "new-node" || doc.http_clients[0].headers.detour != "same" ||
      site.inbounds[1].detour != "same" || site.services[0].detour != "same") die("detour namespace");
  if (doc.route.rules[0].rules[0].rule_set !== "new-set" ||
      join(",", doc.dns.rules[0].rule_set) != "new-set,other" ||
      site.inbounds[2].route_exclude_address_set[0] != "new-set") die("rule set rename");
'
echo 'ok   listener, dial and header namespaces, nested rule set references'
