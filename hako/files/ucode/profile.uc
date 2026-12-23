'use strict';

function valid_name(name) {
  return type(name) == 'string' && match(name, /^[a-z0-9_]{1,32}$/);
}

function subscription_enabled(section) {
  return !!section?.policy_path && section.subscription_enabled == '1';
}

function subscription_prefix(section) {
  return trim(section?.external_policy_name_prefix ?? '');
}

function subscription_node(prefix, tag) {
  return length(prefix) ? prefix + ' · ' + tag : tag;
}

export { valid_name, subscription_enabled, subscription_prefix, subscription_node };
