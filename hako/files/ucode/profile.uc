// Profiles use native documents. UCI package access below is only for legacy upgrades.
'use strict';

const DEVICE = 'hako';
const PREFIX = 'hako_';
// HAKO_SUBSCRIPTION_DIR points the tests at their own
const SUBSCRIPTION_DIR = getenv('HAKO_SUBSCRIPTION_DIR') || '/etc/hako/subscriptions';

// lowercase letters, digits and "_", as UCI package names take them; also
// safe to pass to the shell unquoted
const NAME = /^[a-z0-9_]{1,32}$/;

function valid_name(name) {
  return type(name) == 'string' && match(name, NAME) != null;
}

// the UCI package of a profile, null for an invalid name
function profile_package(name) {
  return valid_name(name) ? PREFIX + name : null;
}

// the profile to generate: HAKO_PROFILE when set, as for viewing a profile
// not in use, else the one in use
function current_profile(uci) {
  return getenv('HAKO_PROFILE') || uci.get(DEVICE, 'main', 'profile') || 'default';
}

// what a subscription of a profile downloaded; null for an invalid name. A
// subscription is named as a UCI section, which makes it safe in the shell
function subscription_file(name, id) {
  return (valid_name(name) && type(id) == 'string' && match(id, /^[A-Za-z0-9_]{1,64}$/))
    ? `${SUBSCRIPTION_DIR}/${name}/${id}.json` : null;
}

// Older UCI extension rows have no switch. A configured URL meant enabled.
// This flag controls only the source, never the group's own enabled state.
function subscription_enabled(section) {
  return !!section?.policy_path && (section.subscription_enabled ?? '1') == '1';
}

// Empty prefixes keep the provider's original name. Old profiles have an
// explicit prefix after migration, including the old default (subscription name).
function subscription_prefix(section) {
  return trim(section?.external_policy_name_prefix ?? '');
}

function subscription_node(prefix, tag) {
  return length(prefix) ? prefix + ' · ' + tag : tag;
}

// Keep section IDs, and thus caches and group/rule references, intact.
// Also used when importing a profile written before config version 8.
function migrate_groups(uci, pkg, test_url) {
  let changed = false;
  for (let id, section in uci.get_all(pkg) ?? {}) {
    if (section['.type'] == 'subscription') {
      const kind = section.group_type == 'urltest' ? 'urltest' : 'selector';
      uci.set(pkg, id, 'outbound');
      uci.set(pkg, id, 'type', kind);
      uci.set(pkg, id, 'external_policy_name_prefix', trim(section.prefix ?? '') || section.tag || id);
      if (section.url)
        uci.set(pkg, id, 'policy_path', section.url);
      if (!section.update_interval)
        uci.set(pkg, id, 'update_interval', '0');
      for (let key in [ 'url', 'prefix', 'group_type' ])
        uci.delete(pkg, id, key);
      if (kind == 'urltest' && test_url)
        uci.set(pkg, id, 'url', test_url);
      changed = true;
    }
    else if (section['.type'] == 'outbound' && section.type in [ 'selector', 'urltest' ]) {
      for (let old, key in { include: 'include_other_group', filter: 'policy_regex_filter' }) {
        if (section[old] == null)
          continue;
        uci.set(pkg, id, key, section[old]);
        uci.delete(pkg, id, old);
        changed = true;
      }
    }
  }
  return changed;
}

export { migrate_groups, DEVICE, SUBSCRIPTION_DIR, valid_name, profile_package, current_profile, subscription_file,
  subscription_enabled, subscription_prefix, subscription_node };
