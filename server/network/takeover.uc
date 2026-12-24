'use strict';

import * as fs from 'fs';
import { cursor } from 'uci';
import { connect } from 'ubus';
import { tun_route, tun_route_params, dns_inbound } from './tun.uc';
import { firewall_plan } from './firewall.uc';
import { require_ok } from '../store/transaction.uc';
import { base } from '../core/process.uc';

const fw4_include = '/etc/nftables.d/0-sing-box-auto-redirect.nft';
const state_file = base + '/network.json';
const table = 'hako';
const families = ['-4', '-6'];

/** @param {string} cmd */
function output(cmd) {
  const p = fs.popen(cmd + ' 2>/dev/null', 'r');
  const text = p?.read('all');
  return p && p.close() == 0 ? (text ?? '') : null;
}

/** @param {object} state */
function record(state) {
  const text = sprintf('%J', state);
  require_ok(fs.writefile(state_file + '.new', text) === length(text) &&
    fs.rename(state_file + '.new', state_file), 'network_state');
}

function previous() {
  if (!fs.stat(state_file)) return null;
  const raw = fs.readfile(state_file) ?? die('network_state');
  let state;
  try { state = json(raw); } catch (e) { die('network_state'); }
  require_ok(state.ns === fs.readlink('/proc/self/ns/net'), 'isolation_unavailable');
  return state;
}

function rules() {
  const result = {};
  for (let family in families) {
    const text = output('/sbin/ip -o ' + family + ' rule show');
    if (!text) die('policy_failed');
    // ip annotates missing interfaces and jump targets after a core crash.
    // These annotations aren't selectors and cannot be passed back to ip.
    result[family] = split(trim(replace(text, / \[(detached|unresolved)\]/g, '')), '\n');
  }
  return result;
}

/**
 * @param {string|array|integer|null} value
 * @returns {array}
 */
function list(value) {
  if (type(value) == 'array') return value;
  return value == null ? [] : [value];
}

// Prefer netifd's lan over the whole LAN zone, which can include VPNs.
// TUN may explicitly select trusted devices, never a WAN or default route.
/**
 * @param {array} include
 * @param {array} exclude
 */
function devices(include, exclude) {
  const uci = cursor(getenv('HAKO_CONFDIR'), getenv('HAKO_SAVEDIR')) ?? die('settings_invalid');
  const ubus = connect() ?? die('procd_unavailable');
  const dump = ubus.call('network.interface', 'dump');
  ubus.disconnect();
  uci.load('network');
  const byName = {};
  const uplinks = [];
  for (let item in dump?.interface ?? []) {
    const device = item.l3_device || item.device;
    if (!device)
      continue;
    const name = item.interface;
    byName[name] = device;
    if ((type(name) == 'string' && match(name, /^wan/i)) || length(filter(list(item.route), (r) => r.mask == 0)))
      push(uplinks, device);
  }
  /** @param {string} name */
  function resolve(name) {
    return byName[name] || uci.get('network', name, 'device');
  }

  const lan = uci.get('network', 'lan') == 'interface' ? resolve('lan') : null;
  const trusted = lan ? [lan] : [];
  if (uci.load('firewall')) {
    uci.foreach('firewall', 'zone', (zone) => {
      const name = zone.name;
      const wan = type(name) == 'string' && match(name, /^wan/i);
      if (!wan && lan && !length(include)) return;
      if (!wan && zone.name != 'lan' && !(length(include) && uc(zone.input ?? '') == 'ACCEPT'))
        return;
      const target = wan ? uplinks : trusted;
      for (let network in list(zone.network))
        push(target, resolve(network));
      for (let device in list(zone.device))
        push(target, device);
    });
  }

  return filter(uniq(trusted), (device) =>
    type(device) == 'string' && match(device, /^[a-zA-Z0-9_.@+-]{1,15}$/) && device != 'lo' &&
    !(device in uplinks) && !(device in exclude) && (!length(include) || device in include));
}

/**
 * @param {object} config
 * @param {{bypass_user: array}} router
 */
export function candidate(config, router) {
  const tun = tun_route(config);
  const dns = dns_inbound(config);
  if (!tun) return { managed: false, lan: [], script: '', uids: [] };
  const params = tun_route_params(config);
  for (let i in [0, 1, 4])
    require_ok(type(params[i]) == 'int' && params[i] > 1 && params[i] < 4294967295, 'invalid_policy');
  require_ok(!(params[0] in [253,254,255]), 'invalid_policy');
  const uids = uniq(list(tun.exclude_uid));
  for (let id in uids)
    require_ok(type(id) == 'int' && id >= 0 && id < 4294967295, 'invalid_policy');
  let lan = [];
  /**
   * @param {array} include
   * @param {array} exclude
   */
  function select_lan(include, exclude) {
    lan = devices(include, exclude);
    return lan;
  }
  const script = firewall_plan(config, router, select_lan, table);
  return {
    managed: true, lan, script, uids, tun: tun.interface_name, dns_port: dns?.port, strict: !!tun.strict_route,
    route_table: params[0], priority: params[1], fallback: params[4], redirect: !!tun.auto_redirect,
    input_mark: params[2], output_mark: params[3], reset_mark: sprintf('0x%x', +(tun.auto_redirect_reset_mark ?? 0x2025)),
    v4: !!length(filter(list(tun.address), a => type(a) == 'string' && index(a, ':') < 0)),
    v6: !!length(filter(list(tun.address), a => type(a) == 'string' && index(a, ':') >= 0))
  };
};

/**
 * @param {string} script
 * @param {boolean} check
 */
function nft(script, check) {
  if (!script) return;
  const path = base + '/batch.nft';
  const batch = 'add table inet hako\ndelete table inet hako\n' + script;
  require_ok(fs.writefile(path, batch) === length(batch), 'firewall_write');
  const rc = system(['/usr/sbin/nft', ...(check ? ['-c'] : []), '-f', path], 2500);
  fs.unlink(path);
  require_ok(rc == 0, check ? 'firewall_check' : 'firewall_apply');
}

/**
 * @param {object} config
 * @param {object} router
 */
export function preflight(config, router) {
  nft(candidate(config, router).script, true);
};

// Save the exact policy baseline before starting the core. A crash leaves
// auto_redirect's nft table, marks and a randomly numbered loopback table.
/**
 * @param {object} config
 * @param {string} id
 */
export function begin(config, id) {
  const plan = candidate(config, {});
  if (!plan.managed) return;
  require_ok(!previous() && output('nft list table inet hako') == null &&
    (!plan.redirect || output('nft list table inet sing-box') == null), 'network_conflict');
  for (let family in families)
    require_ok(!output('ip ' + family + ' route show table ' + plan.route_table), 'network_conflict');
  record({ ns: fs.readlink('/proc/self/ns/net'), id, baseline: rules(), plan,
    had_include: !!fs.lstat(fw4_include) });
};

// The priority range is shared. Claim only the exact rules generated by
// this plan and the UID guards that this process actually installed.
/**
 * @param {string} row
 * @param {string} family
 */
function loopback_table(row, family) {
  const id = match(row, /^1:[[:space:]]+from all lookup ([0-9]+)$/)?.[1];
  if (!id || +id in [0,253,254,255]) return null;
  const raw = output('ip -j ' + family + ' route show table ' + id);
  if (!raw) return null;
  let routes;
  try { routes = json(raw); } catch (e) { return null; }
  if (type(routes) != 'array') return null;
  const address = family == '-4' ? '127.0.0.1' : '::1';
  if (!length(routes) || length(filter(routes, r => r.type != 'local' || r.dst != address || !r.dev))) return null;
  return { id, routes };
}

/** @param {string} row */
function rule_body(row) {
  return trim(substr(row, index(row, ':') + 1));
}

// Without auto_redirect sing-tun uses lookups and jumps. Their priorities
// vary with the address family, interfaces and UID ranges.
/**
 * @param {{priority: integer, route_table: integer, strict: boolean, v4: boolean, v6: boolean}} plan
 * @param {string} family
 * @param {number} priority
 * @param {string} rule
 * @param {array} rows
 */
function tun_rule(plan, family, priority, rule, rows) {
  const end = plan.priority + 10;
  if (priority < plan.priority || priority > end) return false;
  const lookup = match(rule, / lookup ([^ ]+)/)?.[1];
  if (lookup)
    return lookup === '' + plan.route_table || rule == 'not from all dport 53 lookup main suppress_prefixlength 0';
  if (rule == 'from all unreachable') return plan.strict && !(family == '-4' ? plan.v4 : plan.v6);
  if (rule == 'from all nop')
    return priority == end || length(filter(rows, r => int(r) == priority - 2 &&
      match(rule_body(r), / goto ([0-9]+)$/)?.[1] === '' + priority)) > 0;
  const target = match(rule, / (all|iif [^ ]+|uidrange [0-9-]+) goto ([0-9]+)$/)?.[2];
  return target != null && (+target == end || (+target == priority + 2 && +target < end));
}

/**
 * @param {{plan: object, baseline: object}} state
 * @param {string} family
 * @param {array} current
 * @param {array} [added]
 */
export function created(state, family, current, added) {
  const p = state.plan;
  const outputMark = p.output_mark + '/' + p.reset_mark;
  const dest = ' lookup ' + p.route_table;
  const jump = p.priority + 2;
  const jumpRow = 'from all fwmark ' + outputMark + ' goto ' + jump;
  const newRows = filter(current, row => !(row in state.baseline[family]));
  const hasJump = length(filter(newRows, r => int(r) == p.priority && rule_body(r) == jumpRow));
  return filter(newRows, row => {
    const priority = int(row);
    const rule = rule_body(row);
    for (let spec in added ?? []) {
      if (spec[0] == family && priority == +spec[1] && rule == 'from all uidrange ' + spec[2] + ' unreachable') return true;
    }
    if (!p.redirect) return tun_rule(p, family, priority, rule, newRows);
    if (priority == 1) return !!loopback_table(row, family);
    if (priority == p.priority) return rule == jumpRow;
    if (priority == p.priority + 1) return rule == 'from all fwmark ' + p.input_mark + dest;
    if (priority == jump) return hasJump && rule == 'from all nop';
    return priority == p.fallback && rule == 'not from all fwmark ' + outputMark + dest;
  });
};

/**
 * @param {string} family
 * @param {string} row
 */
function remove_rule(family, row) {
  const parts = split(row, /[[:space:]]+/);
  const priority = int(shift(parts));
  require_ok(system(['/sbin/ip', family, 'rule', 'del', 'pref', '' + priority, ...parts]) == 0, 'policy_cleanup');
}

// sing-tun removes priorities from iproute2_rule_index through index+10 on
// shutdown, even when another owner added a rule after startup. Remember the
// exact non-owned selectors before signalling the core.
export function before_stop() {
  const state = previous();
  if (!state || state.protected) return;
  const now = rules(), saved = {};
  for (let family in families) {
    const owned = state.owned?.[family] ?? created(state, family, now[family]);
    saved[family] = filter(list(now[family]), row => {
      const pref = int(row);
      return pref >= state.plan.priority && pref <= state.plan.priority + 10 &&
        !(row in owned);
    });
  }
  // After activation an empty snapshot is authoritative too: another
  // service may have withdrawn the last rule since the original baseline.
  if (state.owned || length(saved['-4']) || length(saved['-6']))
    record({ ...state, protected: saved });
};

/**
 * @param {string} family
 * @param {array} saved
 * @param {array} current
 * @param {{priority: integer}} plan
 */
function restore_rules(family, saved, current, plan) {
  for (let row in saved ?? []) {
    const pref = int(row);
    if (pref < plan.priority || pref > plan.priority + 10 || row in current) continue;
    if (type(row) != 'string') die('policy_restore');
    const args = split(row, /[[:space:]]+/);
    shift(args);
    require_ok(system(['/sbin/ip', family, 'rule', 'add', 'pref', '' + pref, ...args]) == 0, 'policy_restore');
  }
}

/**
 * @param {string} family
 * @param {string} row
 */
function remove_loopback(family, row) {
  const loopback = loopback_table(row, family);
  if (!loopback) return;
  for (let route in loopback.routes)
    require_ok(system(['/sbin/ip', family, 'route', 'del', 'table', loopback.id, 'local', route.dst, 'dev', route.dev]) == 0, 'policy_cleanup');
}

export function down() {
  const state = previous();
  if (!state) return;
  const current = rules();
  for (let family in families) {
    const owned = state.owned?.[family] ?? created(state, family, current[family]);
    // Remove jumps before their target, matching every selector and table.
    for (let row in owned) {
      if (int(row) == 1 && !loopback_table(row, family)) continue;
      if (row in current[family]) remove_rule(family, row);
      remove_loopback(family, row);
    }
    restore_rules(family, state.protected?.[family] ?? state.baseline[family], current[family], state.plan);
  }
  for (let name in state.plan.redirect ? [table, 'sing-box'] : [table]) {
    if (output('nft list table inet ' + name) != null)
      require_ok(system(['/usr/sbin/nft', 'delete', 'table', 'inet', name]) == 0, 'firewall_cleanup');
  }
  if (state.include && fs.readfile(fw4_include) === state.include) {
    require_ok(fs.unlink(fw4_include), 'firewall_cleanup');
    require_ok(system(['/sbin/fw4', 'reload'], 5000) == 0, 'firewall_cleanup');
  }
  require_ok(fs.unlink(state_file), 'network_state');
};

/**
 * @param {integer} pid
 * @param {integer} port
 */
function owns_dns(pid, port) {
  const sockets = {};
  for (let fd in fs.lsdir('/proc/' + pid + '/fd') ?? [])
    sockets[fs.readlink('/proc/' + pid + '/fd/' + fd)] = true;
  for (let protocol in ['tcp', 'udp']) {
    let found = false;
    for (let family in ['', '6']) {
      for (let row in split(fs.readfile('/proc/net/' + protocol + family) ?? '', '\n')) {
        const col = split(trim(row), /[[:space:]]+/);
        if (split(col[1] ?? '', ':')[1] == sprintf('%04X', port) &&
            col[3] == (protocol == 'tcp' ? '0A' : '07') && sockets['socket:[' + col[9] + ']']) found = true;
      }
    }
    if (!found) return false;
  }
  return true;
}

/**
 * @param {{tun: string, dns_port: integer, redirect: boolean, v4: boolean, v6: boolean, route_table: integer}} plan
 * @param {integer} pid
 */
function check_core(plan, pid) {
  const interfaces = [];
  for (let fd in fs.lsdir('/proc/' + pid + '/fdinfo') ?? []) {
    const text = fs.readfile('/proc/' + pid + '/fdinfo/' + fd) ?? '';
    const name = match(text, /iff:[[:space:]]+([^[:space:]]+)/)?.[1];
    if (name && (!plan.tun || name === plan.tun)) push(interfaces, name);
  }
  let names = uniq(interfaces);
  require_ok(length(names), 'tun_not_ready');
  if (plan.dns_port) require_ok(owns_dns(pid, plan.dns_port), 'dns_not_ready');
  if (plan.redirect) require_ok(output('nft list table inet sing-box') != null, 'redirect_missing');
  for (let family in families) {
    if (!(family == '-4' ? plan.v4 : plan.v6)) continue;
    const routes = output('ip ' + family + ' route show table ' + plan.route_table);
    const fields = split(trim(routes ?? ''), /[[:space:]]+/);
    names = filter(names, name => length(filter(fields, (v,i) => v == 'dev' && fields[i + 1] === name)));
    require_ok(length(names), 'tun_route_missing');
  }
  require_ok(length(names) == 1, 'tun_not_ready');
  plan.tun = names[0];
}

/**
 * @param {object} config
 * @param {object} router
 * @param {{id: string, pid: integer}} instance
 */
export function activate(config, router, instance) {
  const plan = candidate(config, router);
  if (!plan.managed) return { managed: false, lan: [] };
  const state = previous();
  require_ok(instance?.id === state?.id && instance?.pid, 'network_conflict');
  check_core(plan, instance.pid);
  const current = rules();
  if (!state.owned)
    for (let family in families) restore_rules(family, state.baseline[family], current[family], plan);
  if (state.owned) {
    for (let family in families) {
      for (let row in state.owned[family]) {
        if (row in current[family]) continue;
        // Hako can repair its UID guard, but not sing-tun's UID jumps.
        if (type(row) != 'string' || !match(row, / uidrange [0-9]+-[0-9]+ unreachable$/)) die('tun_route_missing');
      }
    }
  }
  const actual = output('nft -s list table inet hako');
  const changed = !actual || actual !== state.nft || plan.script !== state.plan.script;
  if (changed) nft(plan.script, true);
  const added = [];
  try {
    for (let family in families) {
      for (let uid in plan.uids) {
        const pair = uid + '-' + uid;
        const pref = '' + (plan.fallback - 1);
        if (length(filter(list(current[family]), r => type(r) == 'string' && index(r, pref + ':') == 0 && index(r, 'uidrange ' + pair + ' unreachable') >= 0))) continue;
        require_ok(system(['/sbin/ip', family, 'rule', 'add', 'pref', pref, 'uidrange', pair, 'unreachable']) == 0, 'policy_failed');
        push(added, [family, pref, pair]);
      }
    }
    if (changed) nft(plan.script, false);
    const after = rules();
    const installed = output('nft -s list table inet hako');
    require_ok(installed, 'firewall_apply');
    if (changed || length(added) || !state.owned) {
      const owned = state.owned ?? {};
      for (let family in families) {
        const rows = list(after[family]);
        const known = owned[family];
        const claimed = known ?? created(state, family, rows, added);
        if (type(claimed) != 'array') die('network_state');
        owned[family] = claimed;
        if (known) for (let spec in added) {
          if (spec[0] != family) continue;
          const guard = filter(rows, row => int(row) == +spec[1] &&
            rule_body(row) == 'from all uidrange ' + spec[2] + ' unreachable')[0];
          if (guard && !(guard in claimed)) push(claimed, guard);
        }
        if (family == '-4' ? plan.v4 : plan.v6)
          require_ok(length(filter(claimed, r => type(r) == 'string' && index(r, 'lookup ' + plan.route_table) >= 0)), 'tun_route_missing');
      }
      // A killed sing-box may leave its fw4 fragment behind. Remember only
      // a new fragment actually installed during this launch.
      if (!state.owned && plan.redirect && !state.had_include && fs.lstat(fw4_include)?.type == 'file')
        state.include = fs.readfile(fw4_include);
      record({ ...state, plan, owned, nft: installed });
    }
  } catch (e) {
    for (let spec in added)
      system(['/sbin/ip', spec[0], 'rule', 'del', 'pref', spec[1], 'uidrange', spec[2], 'unreachable']);
    if (changed && state.nft) nft(state.plan.script, false);
    die('' + e);
  }
  return {
    managed: true, tun: plan.tun, lan: plan.lan, dns_port: plan.dns_port, route_table: plan.route_table,
    ipv4: plan.v4, ipv6: plan.v6, redirect: plan.redirect, bypass_uids: plan.uids, changed: !!(changed || length(added))
  };
};
