#!/bin/sh
# Run on the OpenWrt test guest. Use disposable UCI files and nft --check
# so none of the combinations can replace the active router configuration.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
resources=$root/package
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
mkdir -p "$tmp/.uci"
cp "$root/tests/cases/default/hako" "$tmp/hako"
cp "$resources/template/default.json" "$tmp/profile.json"
cat > "$tmp/network" <<'EOF'
config interface 'lan'
  option device 'br-lan'
config interface 'vpn'
  option device 'vpn-extra'
EOF
cat > "$tmp/firewall" <<'EOF'
config zone
  option name 'lan'
  list network 'lan'
  list network 'vpn'
EOF
export HAKO_ROOT="$tmp" HAKO_TEMPLATE_DIR="$resources/template"
export HAKO_CONFDIR="$tmp" HAKO_SAVEDIR="$tmp/.uci" HAKO_PASSWD="$root/tests/passwd"
config() { uci -c "$tmp" -P "$tmp/.uci" "$@"; }
tun() {
  ucode -e '
    const fs = require("fs"), path = getenv("HAKO_ROOT") + "/profile.json";
    const doc = json(fs.readfile(path)), o = doc.inbounds[0], key = ARGV[1];
    if (ARGV[0] == "read") print(join(" ", o[key] ?? []));
    else {
      if (ARGV[0] == "delete") delete o[key];
      else if (ARGV[0] == "set") o[key] = key == "auto_redirect" ? ARGV[2] == "true" : ARGV[2];
      else {
        o[key] ??= [];
        push(o[key], key == "exclude_uid" ? +ARGV[2] : ARGV[2]);
      }
      fs.writefile(path, sprintf("%J", doc));
    }
  ' "$@"
}
render() {
  config commit hako
  ucode "$root/tests/render.uc" "$tmp" > "$tmp/config.json"
  ucode -L "$root/*.uc" -e '
    import { candidate } from "server.network.takeover";
    const db = require("uci").cursor(getenv("HAKO_ROOT"), getenv("HAKO_SAVEDIR"));
    print(candidate(json(require("fs").readfile(ARGV[0])), db.get_all("hako", "router")).script);
  ' "$tmp/config.json" > "$tmp/rules"
  { echo 'add table inet hako'; echo 'delete table inet hako'; cat "$tmp/rules"; } | nft -c -f -
}
require_rule() { grep -Fq "$1" "$tmp/rules" || { echo "missing: $1"; exit 1; }; }
reject_rule() { if grep -Fq "$1" "$tmp/rules"; then echo "unexpected: $1"; exit 1; fi; }
excluded=$(tun read route_exclude_address)
test -z "$(config -q get hako.firewall || :)"
test "$(echo "$excluded" | wc -w)" -eq 11
test -z "$(tun read route_exclude_address_set || :)"
config add_list hako.router.bypass_user=1234
render
reject_rule 'chain dstnat'
reject_rule 'vpn-extra'
reject_rule 'chain router_output'
reject_rule 'meta mark set'
require_rule 'th dport 53 redirect to :1053'
require_rule 'chain nat_output'
require_rule 'meta skuid { 453, 1234 } counter return'
test "$(jsonfilter -i "$tmp/config.json" -e '@.inbounds[0].exclude_uid[*]' | xargs)" = "453 1234"
test "$(jsonfilter -i "$tmp/config.json" -e '@.inbounds[@.tag="dns-in"].listen_port')" = 1053
echo 'ok user bypass in native TUN and local DNS'

# The default and explicit hijack modes delegate gateway DNS to sing-box.
for mode in hijack native disabled; do
  tun set dns_mode "$mode"
  render
  if [ "$mode" = native ]; then require_rule 'chain dstnat'; else reject_rule 'chain dstnat'; fi
  if [ "$mode" = disabled ]; then reject_rule 'chain nat_output'; else require_rule 'chain nat_output'; fi
  tun set auto_redirect false
  render
  if [ "$mode" = disabled ]; then reject_rule 'chain dstnat'; else require_rule 'chain dstnat'; fi
  reject_rule 'chain nat_output'
  tun set auto_redirect true
done
tun delete dns_mode
echo 'ok gateway and loopback DNS rules across TUN DNS modes'

tun add exclude_uid "321"
tun add exclude_uid "453"
profile_hash=$(sha256sum "$tmp/profile.json")
render
test "$(jsonfilter -i "$tmp/config.json" -e '@.inbounds[0].exclude_uid[*]' | xargs)" = "321 453 1234"
test "$(sha256sum "$tmp/profile.json")" = "$profile_hash"
config delete hako.router.bypass_user
render
reject_rule 'meta skuid'
reject_rule 'chain output_ipv6'
test "$(jsonfilter -i "$tmp/config.json" -e '@.inbounds[0].exclude_uid[*]' | xargs)" = "321 453"
echo "ok user bypass merges with native TUN exclusions without changing the profile"

# Use synthetic netifd names so the guest's real network stays untouched.
cat > "$tmp/network" <<'EOF'
config interface 'testlan'
  option device 'br-test'
config interface 'testguest'
  option device 'br-guest'
config interface 'testvpn'
  option device 'test-wg'
config interface 'testuplink'
  option device 'test-wan'
EOF
cat > "$tmp/firewall" <<'EOF'
config zone
  option name 'lan'
  list network 'testlan'
  list network 'testguest'
config zone
  option name 'vpn'
  option input 'ACCEPT'
  list network 'testvpn'
config zone
  option name 'wan'
  list network 'testuplink'
EOF
config add_list hako.router.bypass_user=dnsmasq
tun delete address
tun add address "172.19.0.1/30"
render
require_rule 'elements = { "br-test", "br-guest" }'
require_rule 'ip6 daddr != @tun_excluded6 reject'
require_rule 'ip6 daddr @tun_excluded6 return'
require_rule 'chain output_ipv6'
require_rule 'chain nat_output'
test "$(grep -c 'meta skuid { 453 } counter return' "$tmp/rules")" -eq 2

# Exercise the fallback chain with interface and MAC filters.
tun set dns_mode native
# Explicit selection can add a trusted VPN. Never add WAN, lo or unknown
# devices to the shared set used for LAN DNS and forwarded IPv6.
for device in br-test test-wg test-wan unknown0; do
  tun add include_interface "$device"
done
render
require_rule 'elements = { "br-test", "test-wg" }'
require_rule 'iifname @lan fib daddr type local'
require_rule 'chain forward_ipv6'
reject_rule 'chain nat_output'
reject_rule 'chain output_ipv6'
reject_rule 'chain router_output'
tun add include_interface "lo"
render
require_rule 'elements = { "br-test", "test-wg" }'
require_rule 'chain nat_output'
require_rule 'chain output_ipv6'

tun add exclude_interface "lo"
config commit hako
if ucode "$root/tests/render.uc" "$tmp" > /dev/null 2>"$tmp/conflict"; then
  echo 'accepted both TUN interface lists' >&2
  exit 1
fi
grep -Fq 'include_interface 和 exclude_interface 不能同时使用' "$tmp/conflict"
tun delete include_interface
tun add exclude_interface "br-guest"
render
require_rule 'elements = { "br-test" }'
reject_rule 'chain nat_output'
reject_rule 'chain output_ipv6'
tun add exclude_interface "br-test"
render
reject_rule 'chain dstnat'
reject_rule 'chain forward_ipv6'

echo 'ok TUN device selection, loopback scope and IPv6'

# Both LAN protections follow the same source MAC filter.
tun delete exclude_interface
tun add include_interface "br-test"
tun add include_interface "lo"
tun add include_mac_address "02:11:22:33:44:AA"
tun add include_mac_address "02-11-22-33-44-aa"
tun add include_mac_address "0211.2233.44bb"
render
require_rule 'elements = { "br-test" }'
require_rule 'elements = { 02:11:22:33:44:aa, 02:11:22:33:44:bb }'
check_mac() {
  for chain in dstnat forward_ipv6; do
    sed -n "/^  chain $chain {/,/^  }/p" "$tmp/rules" | grep -Fq "$1"
  done
  test "$(grep -c '@tun_macs' "$tmp/rules")" -eq 2
  require_rule 'chain nat_output'
  require_rule 'chain output_ipv6'
}
check_mac 'ether saddr != @tun_macs return'
tun add exclude_mac_address "0211223344cc"
config commit hako
if ucode "$root/tests/render.uc" "$tmp" > /dev/null 2>"$tmp/conflict"; then
  echo 'accepted both TUN MAC lists' >&2
  exit 1
fi
grep -Fq 'mutually exclusive' "$tmp/conflict"
tun delete include_mac_address
render
require_rule 'elements = { 02:11:22:33:44:cc }'
check_mac 'ether saddr @tun_macs return'
tun add exclude_mac_address "invalid"
config commit hako
if ucode "$root/tests/render.uc" "$tmp" > /dev/null 2>"$tmp/conflict"; then
  echo 'accepted an invalid source MAC' >&2
  exit 1
fi
grep -Fq 'invalid MAC address' "$tmp/conflict"
tun delete exclude_mac_address
render
reject_rule 'tun_macs'
echo "ok TUN MAC scope, validation and local output"
