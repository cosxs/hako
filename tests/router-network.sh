#!/bin/sh
# Only in a disposable OpenWrt VM with an isolated 192.168.72.0/24 LAN.
# Requires ip-full and kmod-veth. Restores the configuration on exit.
set -eu
[ "${1:-}" = --disposable ] || { echo 'requires a disposable VM' >&2; exit 2; }
umask 077
here=$(cd "$(dirname "$0")" && pwd)
ip -o -4 addr show br-lan | grep -q '192.168.72.1/24'
lan=hako-test-$$
rpc() { ubus -t 12 -S call luci.hako "$@"; }
status() { rpc apply_status; }
get() { jsonfilter -s "$1" -e "@.$2"; }
revision() { rpc config_read '{"scope":"settings"}' | jsonfilter -e '@.revision'; }
wait_applied() {
	for i in $(seq 1 90); do
		s=$(status)
		case "$(get "$s" apply_state)" in
			applied) [ "$(get "$s" applied_generation)" != "$1" ] || return 0 ;;
			failed) echo "$s" >&2; return 1 ;;
		esac
		ucode -e 'sleep(150)'
	done
	echo "$s" >&2
	return 1
}
commit() {
	reply=$(rpc config_save "{\"revision\":\"$(revision)\",$1}")
	[ "$(get "$reply" saved)" = true ] || { echo "$reply" >&2; return 1; }
	wait_applied "$(get "$reply" desired_generation)"
}
tun() { commit "\"scope\":\"profile\",\"ops\":[{\"kind\":\"inbound\",\"id\":\"tun\",\"action\":\"set\",$1}]"; }
dns() { ip netns exec "$lan" nslookup -type=A "$1.hako.test" "$2"; }
s=$(status)
[ "$(get "$s" running_profile)" = default ] && [ "$(get "$s" network.tun)" = hako-tun ] || exit 1
[ "$(get "$s" network.ipv6)" = true ]
[ "$(get "$s" network.dns_port)" = 1053 ]
[ "$(get "$s" network.redirect)" = true ]
dns_uid=$(id -u dnsmasq)
tmp=$(mktemp -d /tmp/hako-net.XXXXXXXX)
restore=
sentinel=
cleanup() {
	set +e
	ip netns delete "$lan"
	if [ -n "$restore" ]; then
		ucode "$tmp/restore.uc" "$tmp"
	fi
	if [ -n "$sentinel" ]; then
		ip -4 rule del pref 9003 from 203.0.113.29/32 lookup 17631
	fi
	rm -r "$tmp"
}
ip netns add "$lan"
trap cleanup EXIT
trap 'exit 1' INT TERM
rpc config_read '{"scope":"profile"}' >"$tmp/inbounds"
cat >"$tmp/restore.uc" <<'UC'
import * as fs from 'fs';
import {connect} from 'ubus';
const bus=connect(null,12);
const saved=filter(json(fs.readfile(ARGV[0]+'/inbounds')).items, i => i.kind == 'inbound' && i.id == 'tun')[0];
function load(scope){return bus.call('luci.hako','config_read',{scope});}
function save(scope, data) {
  const r=bus.call('luci.hako','config_save',{scope,revision:load(scope).revision,...data});
  if (!r?.saved) die('restore failed for '+scope);
}
const row=filter(load('profile').items, i => i.kind == 'inbound' && i.id == 'tun')[0];
const patch={}, unset=[];
for(let k in ['auto_redirect','interface_name','address','include_interface','exclude_interface','exclude_mac_address','include_mac_address']) {
  if(k in saved.value) patch[k]=saved.value[k];
  else if(k in row.value) push(unset,k);
}
save('profile',{ops:[{kind:'inbound',id:'tun',action:'set',value:patch,unset,extra:{enabled:true}}]});
UC
ip link add "hk$$" type veth peer name eth0 netns "$lan"
ip link set "hk$$" master br-lan up
ip -n "$lan" link set lo up
ip -n "$lan" link set eth0 address 02:48:41:4b:4f:02 up
ip -n "$lan" addr add 192.168.72.233/24 dev eth0
ip -n "$lan" route add default via 192.168.72.1
sleep 1
dns web 192.168.72.1 | grep -q 'Address: 198.18.'
dns external 203.0.113.53 | grep -q 'Address: 198.18.'
nslookup -type=A router.hako.test 127.0.0.1 | grep -q 'Address: 198.18.'
nslookup -type=AAAA v6.hako.test ::1 | grep -q 'Address: 2001:2:'
ip netns exec "$lan" ucode "$here/network-peer.uc" 192.168.72.1
echo 'ok TCP/UDP DNS for LAN, external server and local machine'
restore=1
tun '"unset":["interface_name"]'
actual=$(get "$(status)" network.tun)
[ -n "$actual" ] && ip link show dev "$actual" >/dev/null
dns automatic 192.168.72.1 | grep -q 'Address: 198.18.'
tun '"value":{"interface_name":"hako-tun"}'
echo 'ok detected kernel TUN name and restored explicit interface'
initial_pid=$(get "$(status)" core_pid)
if nft list table inet hako | grep -q 'chain router_output'; then exit 1; fi
if nft list chain inet hako dstnat >/dev/null 2>&1; then exit 1; fi
nft -s list chain inet hako nat_output | grep -q "meta skuid $dns_uid counter return"
nft -s list chain inet sing-box output | grep -q "meta skuid $dns_uid counter return"
echo 'ok native TUN and local DNS user bypass'
fw4 reload
nft delete table inet hako
ip -4 rule del pref 32767 uidrange "$dns_uid-$dns_uid" unreachable
ubus send network.interface '{"interface":"lan","action":"ifupdate"}'
sleep 3
ip -4 rule | grep -q "uidrange $dns_uid-$dns_uid unreachable"
nft list table inet hako | grep -q 'chain nat_output'
if nft list chain inet hako dstnat >/dev/null 2>&1; then exit 1; fi
dns repaired 192.168.72.1 | grep -q 'Address: 198.18.'
[ "$(get "$(status)" core_pid)" = "$initial_pid" ]
echo 'ok fw4 reload, table and UID-rule repair'
if ip -4 rule | grep -q '^9003:'; then exit 1; fi
ip -4 rule add pref 9003 from 203.0.113.29/32 lookup 17631
sentinel=1
tun '"value":{"auto_redirect":false}'
nft list chain inet hako dstnat | grep -q 'redirect to :1053'
dns fallback 192.168.72.1 | grep -q 'Address: 198.18.'
ip -4 rule | grep -q 'from 203.0.113.29 lookup 17631'
ip -4 rule | grep -q "uidrange $dns_uid-$dns_uid goto 9010"
tun '"value":{"auto_redirect":true}'
if nft list chain inet hako dstnat >/dev/null 2>&1; then exit 1; fi
dns native 192.168.72.1 | grep -q 'Address: 198.18.'
ip -4 rule | grep -q 'from 203.0.113.29 lookup 17631'
echo 'ok non-redirect policy cleanup and foreign rule restoration'
tun '"value":{"exclude_mac_address":["02:48:41:4b:4f:02"]}'
ip -4 rule | grep -q 'from 203.0.113.29 lookup 17631'
nft list table inet hako | grep -qi '02:48:41:4b:4f:02'
tun '"unset":["exclude_mac_address"],"value":{"include_interface":["br-lan"]}'
dns included 192.168.72.1 | grep -q 'Address: 198.18.'
echo 'ok MAC and interface scope'
tun '"unset":["include_interface"],"value":{"address":["172.19.0.1/30"]}'
nft list table inet hako | grep -q 'chain forward_ipv6'
tun '"extra":{"enabled":false}'
if nft list tables | grep -qE 'inet (sing-box|hako)$'; then exit 1; fi
if ip rule | grep -qE "lookup 2022|uidrange $dns_uid-$dns_uid "; then exit 1; fi
ip -4 rule | grep -q 'from 203.0.113.29 lookup 17631'
ip -4 rule del pref 9003 from 203.0.113.29/32 lookup 17631
sentinel=
ucode "$tmp/restore.uc" "$tmp"
wait_applied "$(get "$(status)" desired_generation)"
dns restored 192.168.72.1 | grep -q 'Address: 198.18.'
restore=
echo 'ok IPv6 protection, clean TUN disable, unrelated rule and restored traffic'
