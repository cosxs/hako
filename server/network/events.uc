'use strict';

import * as loop from 'uloop';

// netifd, fw4 and procd share the manager's ubus connection.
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

  let service;
  const observe = loop.interval(1000, function() {
    const status = apply.status();
    const services = status.network.services;
    const wanted = status.enabled && type(services) == 'array' && length(services);
    if (wanted && !service) {
      service = bus.subscriber(function(event) {
        if (!(event.type in ['instance.start','instance.stop','service.start','service.stop'])) return;
        if (event.data?.service in (apply.status().network.services ?? [])) apply.refresh(event.type);
      });
      if (!service?.subscribe('service')) {
        if (service) service.remove();
        service = null;
      }
    } else if (!wanted && service) {
      service.remove();
      service = null;
    }

  }) ?? die('timer_failed');
  // Recover from a lost notification or an out-of-band table deletion.
  const audit = loop.interval(30000, () => {
    if (apply.status().network.managed) apply.refresh('audit');
  }) ?? die('timer_failed');
  return () => {
    observe.cancel();
    audit.cancel();
    if (service) service.remove();
    for (let listener in listeners) listener.remove();
  };
};
