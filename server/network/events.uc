'use strict';

import * as loop from 'uloop';

// netifd and fw4 share the manager's ubus connection.
/**
 * @param {ubus.connection} bus
 * @param {{refresh: function, status: function}} apply
 */
export function network_events(bus, apply) {
  const listeners = [];
  /**
   * @param {string} name
   * @param {function} callback
   */
  function listen(name, callback) {
    const listener = bus.listener(name, callback);
    if (listener) push(listeners, listener);
  }
  for (let event in ['network.interface', 'network.device', 'firewall.*'])
    listen(event, (type) => apply.refresh(type));
  listen('config.change', (type, data) => {
    if (data.package in ['network', 'firewall']) apply.refresh(type);
  });

  // Recover from a lost notification or an out-of-band table deletion.
  const audit = loop.interval(30000, () => {
    if (apply.status().network.managed) apply.refresh('audit');
  }) ?? die('timer_failed');
  return () => {
    audit.cancel();
    for (let listener in listeners) listener.remove();
  };
};
