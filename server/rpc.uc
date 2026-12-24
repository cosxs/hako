'use strict';

import { STATUS_INVALID_ARGUMENT, STATUS_NOT_FOUND } from 'ubus';

/**
 * @typedef {object} RpcRequest
 * @property {object} args
 * @property {function} reply
 * @property {function} defer
 */

// uhttpd adds ubus_rpc_session after checking access. The native ucode
// binding rejects undeclared keys. Never echo the session in a response.
/**
 * @param {object} info
 * @param {number} started
 * @param {{startup: object, status: function}} tasks
 * @param {{read: function, reload: function, save: function, query: function, fetch: function, control: function, status: function}} config
 * @param {{status: function, refresh: function, retry: function}} apply
 * @param {{query: function, install: function, summary: function, traffic: function}} maintenance
 * @param {boolean} live
 * @param {{check: function, details: function, upgrade: function, status: function}|null} updates
 */
export function methods(info, started, tasks, config, apply, maintenance, live, updates) {
  const session = { ubus_rpc_session: '' };
  const scope = { ...session, scope: '', profile: '' };
  const base = { ...session, profile: '' };
  const write = { ...base, revision: '' };
  /**
   * @param {string} method
   * @param {function} fn
   * @param {object} args
   */
  function rpc(method, fn, args) {
    return {
      args,
      /** @param {RpcRequest} req */
      call: function(req) { fn(req, method); }
    };
  }
  /**
   * @param {string} name
   * @param {object} [args]
   */
  const sys = (name, args) => rpc(name, maintenance.query, { ...session, ...args });
  return {
    overview: sys('overview', {}),
    traffic: {
      args: session,
      /** @param {RpcRequest} req */
      call: function(req) { req.reply(maintenance.traffic()); }
    },
    latency: sys('latency', {}),
    external_ip: sys('external_ip', {}),
    log_read: sys('log_read', { name: '', offset: 0 }),
    outbounds: sys('outbounds', {}),
    select: sys('select', { group: '', outbound: '' }),
    delay: sys('delay', { group: '', node: '' }),
    tailscale_status: sys('tailscale_status', { profile: '', id: '' }),
    tailscale_auth: sys('tailscale_auth', { profile: '', id: '', action: '' }),
    core_install: { args: session, call: maintenance.install },
    plugin_check: {
      args: session,
      /** @param {RpcRequest} req */
      call: function(req) { req.reply(updates?.check() ?? { error: 'busy' }); }
    },
    plugin_release: {
      args: session,
      /** @param {RpcRequest} req */
      call: function(req) { req.reply(updates?.details() ?? { error: 'busy' }); }
    },
    plugin_upgrade: {
      args: { ...session, token: '' },
      /** @param {RpcRequest} req */
      call: function(req) { req.reply(updates?.upgrade(req.args.token) ?? { error: 'busy' }); }
    },
    config_read: { args: scope, call: config.read },
    config_reload: { args: scope, call: config.reload },
    config_save: rpc('config_save', config.save, { ...scope, revision: '', ops: [], content: '', changes: {} }),
    config_defaults: rpc('config_defaults', config.query, { ...base, kind: '' }),
    config_runtime: {
      args: base,
      /** @param {RpcRequest} req */
      call: function(req) {
        const status = apply.status();
        if (!status.running || status.running_profile !== req.args.profile)
          return req.reply({ error: 'not_running' });
        config.query(req, 'config_runtime');
      }
    },
    config_preview: rpc('config_preview', config.query, base),
    config_references: rpc('config_references', config.query, { ...base, kind: '', tag: '' }),
    profile_list: rpc('profile_list', config.query, session),
    profile_export: rpc('profile_export', config.query, base),
    profile_create: rpc('profile_create', config.save, { ...write, title: '' }),
    profile_copy: rpc('profile_copy', config.save, { ...write, title: '', source: '' }),
    profile_import: rpc('profile_import', config.save, { ...write, title: '', content: '' }),
    profile_rename: rpc('profile_rename', config.save, { ...write, title: '' }),
    profile_delete: rpc('profile_delete', config.save, write),
    profile_use: rpc('profile_use', config.save, write),
    profile_remote: rpc('remote', config.fetch, { ...session, title: '', url: '', interval: '' }),
    profile_refresh: rpc('profile_refresh', config.fetch, base),
    group_update: rpc('group_update', config.fetch, { ...base, id: '' }),
    group_state: rpc('group_state', config.query, { ...base, draft: '' }),
    upstream_dns: sys('upstream_dns', {}),
    router_options: sys('router_options', {}),
    wireguard_keypair: sys('wireguard_keypair', {}),
    network_refresh: {
      args: session,
      /** @param {RpcRequest} req */
      call: function(req) { req.reply({ queued: apply.refresh('manual') }); }
    },
    apply_status: {
      args: { ubus_rpc_session: '' },
      /** @param {RpcRequest} req */
      call: function(req) { req.reply(apply.status()); }
    },
    mode_set: rpc('mode_set', config.save, { ...session, revision: '', mode: '' }),
    apply_retry: { args: { ubus_rpc_session: '', desired_generation: 0 }, call: apply.retry },
    service_control: {
      args: { ubus_rpc_session: '', action: '', desired_generation: 0 },
      call: config.control
    },
    status: {
      args: session,
      /** @param {RpcRequest} req */
      call: function(req) {
        function summary() {
          return { ...info, ...apply.status(), manager_uptime: clock(true)[0] - started,
            connected: true, task_id: tasks.startup.task_id, task_state: tasks.startup.state,
            config: config.status(), plugin_update: updates?.status() };
        }
        if (!live) return req.reply(summary());
        maintenance.summary(req, summary);
      }
    },
    task_status: {
      args: { ubus_rpc_session: '', task_id: '' },
      /** @param {RpcRequest} req */
      call: function(req) {
        if (!req.args.task_id)
          return req.reply(null, STATUS_INVALID_ARGUMENT);
        const task = tasks.status(req.args.task_id);
        if (!task) return req.reply(null, STATUS_NOT_FOUND);
        req.reply(task);
      }
    }
  };
};
