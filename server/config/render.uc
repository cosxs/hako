// Shared renderer. Callers supply disposable documents and a source snapshot.
'use strict';
import { expand_groups } from './groups.uc';
import { dns_listener, tun_mac_filter, tun_route } from '../network/tun.uc';
import { router_users, bypass_ids } from '../system/accounts.uc';
import { array, GROUPS, read_items, assemble, has_service_listener, state_path } from './native.uc';

/**
 * @typedef {object} SingBoxConfig
 * @property {object} [log]
 * @property {array} [inbounds]
 * @property {array} [services]
 * @property {object} [experimental]
 * @property {object} [dns]
 * @property {object} [ntp]
 * @property {array} [http_clients]
 * @property {array} [outbounds]
 * @property {array} [endpoints]
 * @property {object} [route]
 */

// Check the final subscription overlay, including the staged download.
// A paused local endpoint still owns its label and identity directory.
/**
 * @param {SingBoxConfig} config
 * @param {array} profileItems
 * @param {array} deviceItems
 * @param {array} subNodes
 * @param {function} group_issue
 */
function check_endpoints(config, profileItems, deviceItems, subNodes, group_issue) {
  const inbound = { 'dns-in': true }, targets = {}, directories = {}, dns = {};
  for (let item in deviceItems)
    if (item.kind == 'inbound' && item.value.tag)
      inbound[item.value.tag] = item.extra.enabled != '0' ? item.value.type : null;

  /**
   * @param {{tag: string, type: string, state_directory: string}} v
   * @param {boolean} enabled
   */
  function register(v, enabled) {
    if (v.tag && v.tag in inbound) group_issue('端点标签已被入站使用：' + v.tag);
    if (v.type == 'tailscale') {
      const dir = state_path(v.state_directory);
      if (dir in directories) group_issue('Tailscale 端点必须使用独立的 state_directory');
      directories[dir] = true;
    }
    if (enabled && v.tag) targets[v.tag] = v.type;
  }
  for (let item in profileItems)
    if (item.kind == 'endpoint') register(item.value, item.extra.enabled != '0');
  for (let entry in subNodes)
    if (entry.endpoint) register(entry.node, true);

  /** @param {{preferred_by: array, rules: array}} rule */
  function check_rule(rule) {
    for (let tag in array(rule.preferred_by))
      if (!(tag in targets)) group_issue('路由规则 preferred_by 引用的端点 ' + tag + ' 不存在或已停用');
    for (let child in rule.rules ?? []) check_rule(child);
  }
  for (let rule in config.route?.rules ?? []) check_rule(rule);
  for (let service in config.services ?? []) {
    if (service.type != 'derp') continue;
    for (let tag in array(service.verify_client_endpoint))
      if (targets[tag] != 'tailscale') group_issue('DERP 的 verify_client_endpoint 需要已启用的 Tailscale 端点：' + tag);
    for (let tag in array(service.verify_client_inbound))
      if (inbound[tag] != 'tailcat') group_issue('DERP 的 verify_client_inbound 需要已启用的 Tailcat 入站：' + tag);
  }
  for (let server in config.dns?.servers ?? []) {
    if (server.type != 'tailscale') continue;
    const tag = server.endpoint;
    if (!tag || targets[tag] != 'tailscale') group_issue('DNS 服务器 ' + server.tag + ' 需要一个已启用的 Tailscale 端点');
    else if (tag in dns) group_issue('Tailscale 端点 ' + tag + ' 只能绑定一个 DNS 服务器');
    else dns[tag] = true;
  }
}

/**
 * @param {uci.cursor} uci
 * @param {string} profile
 * @param {SingBoxConfig} config
 * @param {SingBoxConfig} device
 * @param {{rows: array, local: array, quiet: boolean, draft: object, sources: object}} options
 */
export function render(uci, profile, config, device, options) {
  const deviceItems = array(options.local ?? read_items(uci, '@device', device));
  const profileItems = array(options.rows ?? read_items(uci, profile, config));
  const items = filter(profileItems, (i) => i.extra.enabled != '0');
  assemble(config, items, false);
  assemble(device, filter(deviceItems, (i) => i.extra.enabled != '0'), true);

  if (device.log) config.log = device.log;
  const inbounds = array(device.inbounds);
  config.inbounds = inbounds;
  config.experimental = { ...(config.experimental ?? {}) };
  for (let name in [ 'clash_api', 'cache_file' ]) {
    if (device.experimental?.[name]) config.experimental[name] = device.experimental[name];
    else delete config.experimental[name];
  }
  const services = filter(array(config.services), (s) => s.type != 'api');
  for (let service in device.services ?? [])
    if (has_service_listener(service)) push(services, service);
  if (length(services) || config.services != null) config.services = services;

  const users = bypass_ids(uci.get('hako', 'router', 'bypass_user'), router_users());
  for (let inbound in config.inbounds) {
    if (inbound.type != 'tun') continue;
    if (length(inbound.include_interface) && length(inbound.exclude_interface))
      die('include_interface 和 exclude_interface 不能同时使用');
    const mac = tun_mac_filter(inbound);
    if (mac) inbound[mac.key] = mac.addresses;
    if (inbound.auto_route && length(users))
      inbound.exclude_uid = uniq([ ...array(inbound.exclude_uid), ...users ]);
  }

  // The gateway and loopback DNS redirects need a local destination. Only
  // materialize it in the running TUN configuration, never in a user's file.
  const tun = tun_route(config);
  if (tun && tun.dns_mode != 'disabled' && !dns_listener(config))
    push(inbounds, { type: 'direct', tag: 'dns-in', listen: '::', listen_port: 1053 });

  const groups = expand_groups(profileItems, items, options);
  const subNodes = groups.subNodes, outbounds = groups.outbounds;
  const report = groups.report, issues = groups.issues;
  check_endpoints(config, profileItems, deviceItems, subNodes, (message) => {
    push(issues, message);
    if (!options.quiet) warn('hako: ' + message + '\n');
  });

  // a node of a subscription resolves its server with the DNS servers of the
  // profile: one of the subscription's own is dropped, so the default resolver
  // of the route does it
  const dnsServerTags = map(array(config.dns?.servers), (server) => server.tag);
  for (let n in subNodes) {
    const resolver = n.node.domain_resolver;
    const server = (type(resolver) == 'object') ? resolver.server : resolver;
    if (server != null && !(server in dnsServerTags))
      delete n.node.domain_resolver;
  }
  let at = length(outbounds);
  while (at > 1 && outbounds[at - 1].type in GROUPS) at--;
  const endpoints = array(config.endpoints);
  for (let n in subNodes) {
    if (n.endpoint) push(endpoints, n.node);
    else splice(outbounds, at++, 0, n.node);
  }
  if (length(endpoints)) config.endpoints = endpoints;
  if (length(outbounds) || config.outbounds != null) config.outbounds = outbounds;
  return { config, report, issues };
};
