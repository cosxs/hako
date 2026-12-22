// Bridge the existing form controls to the native source objects. A batch is
// evaluated against one snapshot and committed by manage.uc after validation.
'use strict';
import { forms, form_item, refs_for, patch_fields } from 'hako.forms';
import { read_items, save_extras, assemble, array, GROUPS } from 'hako.native';

const DEVICE = [ 'log', 'service', 'experimental', 'inbound', 'hako' ];
const EDITABLE = [ ...DEVICE, 'dns', 'dns_server', 'dns_rule', 'route', 'route_rule',
  'route_subrule', 'rule_set', 'http_client', 'ntp', 'outbound' ];
const UCI_KEYS = {
  logs: [ 'auto_clean', 'retention_days' ],
  latency: [ 'url', 'timeout' ],
  router: [ 'proxy', 'dns', 'bypass_user', 'bypass_group', 'bypass_service' ]
};

function snapshot(uci, name, doc, site) {
  const local = read_items(uci, '@device', site);
  const source = read_items(uci, name, doc);
  const rows = forms([ ...source, ...local ]);
  const settings = [];
  uci.foreach('hako', 'hako', (s) => push(settings, s));
  return { local, source, rows: [ ...settings, ...rows ] };
}

function visible(rows, device) {
  const shown = filter(rows, (s) => device ? (s['.type'] in DEVICE)
    : !(s['.type'] in [ 'inbound', 'experimental', 'hako' ]));
  for (let i, row in shown) row['.index'] = i;
  return shown;
}

function check_id(id) {
  if (type(id) != 'string' || !match(id, /^[A-Za-z0-9_]{1,64}$/))
    die('表单标识无效');
}

function validate_values(values) {
  if (type(values) != 'object') die('无效的表单');
  for (let key, value in values) {
    if (!match(key, /^[a-z][a-z0-9_]*$/)) die('无效的字段');
    for (let v in array(value))
      if (type(v) != 'string' || match(v, /[\r\n]/)) die(`${key} 不允许换行`);
  }
}

function validate_users(users) {
  const seen = {};
  for (let user in users) {
    if (type(user) != 'object' || type(user.username) != 'string' || !length(trim(user.username)) ||
        type(user.password) != 'string' || !length(user.password))
      die('请填写完整的用户名和密码');
    if (exists(seen, user.username)) die('用户名重复');
    seen[user.username] = true;
  }
}

function set_setting(uci, id, values) {
  if (!UCI_KEYS[id]) die('此设置不可修改');
  if (!uci.get('hako', id)) uci.set('hako', id, 'hako');
  for (let key, v in values) {
    if (!(key in UCI_KEYS[id])) die('无效的设置项');
    if (!length(v)) uci.delete('hako', id, key);
    else if (!uci.set('hako', id, key, v)) die('无法保存设备设置');
  }
}

// Resolve references once against the final edit set. Return whether an edit
// to a profile also changed a device-owned reference.
function update_references(old, rows, items, endpoints) {
  const renamed = {}, deleted = {}, renamedSets = {}, dns = {}, clients = {};
  const targets = { outbound: renamed, rule_set: renamedSets, dns_server: dns, http_client: clients };
  const current = {};
  for (let row in rows) current[row['.name']] = row;
  for (let id, row in old) {
    const kind = row['.type'], tag = row.tag;
    if (!tag || !targets[kind]) continue;
    if (!current[id]) {
      if (kind == 'outbound') deleted[tag] = true;
    } else if (tag != current[id].tag) {
      targets[kind][tag] = current[id].tag;
    }
  }
  let deviceChanged = false;
  for (let item in items) {
    const v = item.value;
    if (item.kind == 'dns' && dns[v.final]) v.final = dns[v.final];
    if (item.kind == 'route') {
      const resolver = v.default_domain_resolver;
      if (type(resolver) == 'object') {
        if (dns[resolver.server]) resolver.server = dns[resolver.server];
      } else if (dns[resolver]) v.default_domain_resolver = dns[resolver];
      if (clients[v.default_http_client]) v.default_http_client = clients[v.default_http_client];
    }
    if (item.kind == 'route_rule' && v.action == 'resolve' && dns[v.server]) v.server = dns[v.server];
    if (item.kind == 'rule_set' && clients[v.http_client]) v.http_client = clients[v.http_client];
    if (item.kind == 'outbound' && v.realm && clients[v.realm.http_client])
      v.realm.http_client = clients[v.realm.http_client];
    if (item.kind == 'service' && v.dashboard && clients[v.dashboard.http_client]) {
      v.dashboard.http_client = clients[v.dashboard.http_client];
      deviceChanged = true;
    }
  }
  // Resolve native tags here, including unedited rules nested under logical parents.
  if (length(keys(renamedSets))) {
    function update_set(value, key) {
      const tags = value[key];
      if (!length(filter(array(tags), (tag) => renamedSets[tag]))) return false;
      value[key] = type(tags) == 'array' ? map(tags, (tag) => renamedSets[tag] ?? tag) : renamedSets[tags];
      return true;
    }
    function update_rule(rule) {
      update_set(rule, 'rule_set');
      for (let child in rule.rules ?? []) update_rule(child);
    }
    for (let item in items) {
      if (item.kind in [ 'dns_rule', 'route_rule' ]) update_rule(item.value);
      if (item.kind == 'inbound') {
        for (let key in [ 'route_address_set', 'route_exclude_address_set' ])
          if (update_set(item.value, key)) deviceChanged = true;
      }
    }
  }
  if (length(keys(renamed)) || length(keys(deleted))) {
    function ref(value) {
      if (deleted[value]) die(`仍有配置引用 ${value}，请先修改引用`);
      return renamed[value] ?? value;
    }
    function rewrite(v, listener) {
      if (type(v) == 'array') {
        for (let entry in v) rewrite(entry);
      } else if (type(v) == 'object') {
        for (let key, entry in v) {
          // A listener's own detour names another inbound. A nested dial
          // option still names an outbound. Header names are user data.
          if ((listener && key == 'detour') || key in [ 'headers', 'extra_headers' ]) continue;
          if (key in [ 'detour', 'outbound', 'external_ui_download_detour' ] && type(entry) == 'string')
            v[key] = ref(entry);
          else rewrite(entry);
        }
      }
    }
    for (let item in items) {
      const v = item.value;
      if (item.kind == 'route' && v.final) v.final = ref(v.final);
      if (item.kind == 'outbound' && v.type in GROUPS) {
        if (v.default && deleted[v.default]) delete v.default;
        if (v.default) v.default = ref(v.default);
        v.outbounds = map(filter(array(v.outbounds), (m) => !deleted[m]), ref);
        if (item.extra.include_other_group)
          item.extra.include_other_group = map(filter(array(item.extra.include_other_group), (m) => !deleted[m]), ref);
      }
      if (item.kind == 'clash_api' && renamed[v.external_ui_download_detour]) deviceChanged = true;
      // DNS and route children are separate items. Visit their references once.
      if (!(item.kind in [ 'route', 'dns' ])) rewrite(v, item.kind in [ 'inbound', 'service' ]);
    }
    rewrite(endpoints);
  }
  return deviceChanged;
}

function change(uci, name, doc, site, ops) {
  const state = snapshot(uci, name, doc, site);
  const old = {}, orig = {}, edited = {};
  for (let row in state.rows) old[row['.name']] = row;
  for (let item in [ ...state.source, ...state.local ]) orig[item.id] = item;
  let rows = map(state.rows, (row) => ({ ...row }));
  const before = refs_for(state.rows);
  let profileChanged = false, deviceChanged = false;
  for (let op in ops) {
    if (op.action == 'order') {
      const order = op.sections;
      const reordered = filter(rows, (s) => s['.name'] in order);
      if (length(reordered) != length(uniq(order)) || length(order) != length(reordered))
        die('列表已变化，请刷新');
      sort(reordered, (a, b) => index(order, a['.name']) - index(order, b['.name']));
      let n = 0;
      rows = map(rows, (s) => s['.name'] in order ? reordered[n++] : s);
      profileChanged = true;
      continue;
    }
    const id = op.id;
    check_id(id);
    let row = filter(rows, (s) => s['.name'] == id)[0];
    if (op.action == 'add') {
      if (row || !(op.kind in EDITABLE)) die('配置项已存在或无法创建');
      row = { '.name': id, '.type': op.kind };
      push(rows, row);
    }
    if (!row) die('配置项已变化，请刷新');
    const k = row['.type'];
    if (k == 'hako') {
      if (op.action == 'delete') die('不能删除设备设置');
      validate_values(op.values);
      set_setting(uci, id, op.values);
      continue;
    }
    if (k == 'experimental' && !(id in [ 'clash_api', 'cache_file' ])) die('无效的实验性设置');
    if (k in DEVICE) deviceChanged = true;
    else profileChanged = true;
    if (op.action == 'delete') {
      rows = filter(rows, (s) => s != row);
      continue;
    }
    edited[id] = true;
    for (let key, v in op.values) {
      if (!match(key, /^[a-z][a-z0-9_]*$/) || !(type(v) in [ 'string', 'array' ])) die('无效的表单字段');
      if (!length(v)) delete row[key];
      else row[key] = v;
    }
  }
  const refs = refs_for(rows);
  const local = [], source = [];
  for (let row in rows) {
    const id = row['.name'], k = row['.type'];
    if (k in [ 'hako', 'route_subrule' ]) continue;
    let item = orig[id];
    if (edited[id]) {
      const next = form_item(row, refs, rows);
      // Validate the edited list only, so imported duplicates can be repaired.
      if (k == 'inbound' && row.type == 'mixed' && row.users !== old[id]?.users)
        validate_users(next.value.users ?? []);
      if (item && (k != 'outbound' || row.type == old[id].type)) {
        const prior = form_item(old[id], before, state.rows);
        next.value = patch_fields(item.value, prior.value, next.value);
      }
      item = next;
    }
    if (!item) die('无法定位原始配置');
    push(k in DEVICE ? local : source, item);
  }
  if (update_references(old, rows, [ ...source, ...local ], doc.endpoints)) deviceChanged = true;
  if (profileChanged) {
    if (uci.get('hako', 'profile_' + name, 'type') == 'remote') die('远程配置只读，请先复制为本地配置');
    assemble(doc, source, false);
    save_extras(uci, name, source);
  }
  if (deviceChanged) {
    assemble(site, local, true);
    save_extras(uci, '@device', local);
  }
  return { profileChanged, deviceChanged, source, local };
}

export { snapshot, visible, change };
