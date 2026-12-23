'use strict';

// Only fields edited by the NTP form are writable. Existing opaque options
// stay on the native object, including options inside domain_resolver.
const boolean_keys = [
  'enabled', 'reuse_addr', 'disable_tcp_keep_alive', 'tcp_fast_open',
  'tcp_multi_path', 'bind_address_no_port', 'udp_fragment'
];
const string_keys = [
  'server', 'bind_interface', 'inet4_bind_address', 'inet6_bind_address', 'netns'
];
const duration_keys = ['tcp_keep_alive', 'tcp_keep_alive_interval', 'connect_timeout', 'interval'];
const duration = /^(0|([0-9]+([.][0-9]*)?|[.][0-9]+)(ns|us|µs|μs|ms|s|m|h|d)(([0-9]+([.][0-9]*)?|[.][0-9]+)(ns|us|µs|μs|ms|s|m|h|d))*)$/;

/**
 * @param {boolean|array|null} ok
 * @param {string} key
 */
function check(ok, key) {
  if (!ok) die('invalid_field:' + key);
}

/**
 * @param {string|number|boolean|object|array|null} value
 * @param {regexp} [pattern]
 * @param {boolean} [nonzero]
 */
function text(value, pattern, nonzero) {
  return type(value) == 'string' && length(trim(value)) > 0 && length(value) <= 1024 &&
    (!pattern || match(value, pattern)) && (!nonzero || match(value, /[1-9]/));
}

/** @param {string|number|boolean|object|array|null} value */
function uint32(value) {
  return type(value) == 'int' && value >= 0 && value <= 4294967295;
}

/** @param {{enabled: boolean, server: string}} ntp */
export function validate_ntp(ntp) {
  check(type(ntp) == 'object', 'ntp');
  if (ntp.enabled) check(text(ntp.server), 'server');
  for (let key, value in ntp) {
    if (key in boolean_keys) check(type(value) == 'bool', key);
    if (key in string_keys) check(text(value), key);
    if (key in duration_keys) check(text(value, duration, key == 'interval'), key);
    if (key == 'server_port') check(type(value) == 'int' && value > 0 && value <= 65535, key);
    if (key == 'routing_mark') check(uint32(value) ||
      (text(value, /^(0x[0-9a-fA-F]{1,8}|[0-9]{1,10})$/) && uint32(+value)), key);
    if (key == 'detour') check(type(value) == 'object' ? text(value.tag) : text(value), key);
    if (key == 'domain_resolver') {
      if (text(value)) continue;
      check(type(value) == 'object' && text(value.server), key);
      for (let name in ['disable_cache', 'disable_optimistic_cache'])
        if (name in value) check(type(value[name]) == 'bool', key + '.' + name);
      if ('rewrite_ttl' in value) check(uint32(value.rewrite_ttl), key + '.rewrite_ttl');
      if ('timeout' in value) check(text(value.timeout, duration), key + '.timeout');
    }
  }
};
