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
  router: [ 'proxy', 'dns', 'bypass_user', 'bypass_group', 'bypass_service' ],
  firewall: [ 'ipv6', 'interface', 'bypass_address', 'bypass_address6' ]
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

function set_setting(uci, id, values) {
  if (!UCI_KEYS[id]) die('此设置不可修改');
  if (!uci.get('hako', id)) uci.set('hako', id, 'hako');
  for (let key, v in values) {
    if (!(key in UCI_KEYS[id])) die('无效的设置项');
    if (!length(v)) uci.delete('hako', id, key);
    else if (!uci.set('hako', id, key, v)) die('无法保存设备设置');
  }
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
  const renamed = {}, deleted = {}, renamedSets = {}, dns = {}, clients = {};
  for (let row in rows) {
    const previous = old[row['.name']]?.tag;
    if (!previous || previous == row.tag) continue;
    if (row['.type'] == 'dns_server') dns[previous] = row.tag;
    if (row['.type'] == 'http_client') clients[previous] = row.tag;
  }
  for (let row in rows)
    if (row['.type'] == 'rule_set' && old[row['.name']]?.tag && row.tag != old[row['.name']].tag)
      renamedSets[old[row['.name']].tag] = row.tag;
  for (let row in state.rows) {
    if (row['.type'] != 'outbound') continue;
    const current = filter(rows, (s) => s['.name'] == row['.name'])[0];
    if (!current) deleted[row.tag] = true;
    else if (row.tag != current.tag) renamed[row.tag] = current.tag;
  }
  for (let row in rows) {
    const id = row['.name'], k = row['.type'];
    if (k in [ 'hako', 'route_subrule' ]) continue;
    let item = orig[id];
    if (edited[id]) {
      const next = form_item(row, refs, rows);
      if (item && (k != 'outbound' || row.type == old[id].type)) {
        const prior = form_item(old[id], before, state.rows);
        next.value = patch_fields(item.value, prior.value, next.value);
      }
      item = next;
    }
    if (!item) die('无法定位原始配置');
    push(k in DEVICE ? local : source, item);
  }
  for (let item in [ ...source, ...local ]) {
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
  // A ruleset rename must also update unedited native rows. Their references
  // are tags, not pointers to a UCI section.
  if (length(keys(renamedSets))) {
    for (let item in [ ...source, ...local ]) {
      const fields = item.kind == 'inbound' ? [ 'route_address_set', 'route_exclude_address_set' ] :
        (item.kind in [ 'dns_rule', 'route_rule' ] ? [ 'rule_set' ] : []);
      for (let key in fields) {
        const refs = item.value[key];
        if (!length(filter(array(refs), (tag) => renamedSets[tag]))) continue;
        item.value[key] = type(refs) == 'array' ? map(refs, (tag) => renamedSets[tag] ?? tag) : renamedSets[refs];
        if (item.kind == 'inbound') deviceChanged = true;
      }
    }
  }
  if (length(keys(renamed)) || length(keys(deleted))) {
    function ref(value) {
      if (deleted[value]) die(`仍有配置引用 ${value}，请先修改引用`);
      return renamed[value] ?? value;
    }
    function rewrite(v) {
      if (type(v) == 'array') {
        for (let entry in v) rewrite(entry);
      } else if (type(v) == 'object') {
        for (let key, entry in v) {
          if (key in [ 'detour', 'outbound', 'external_ui_download_detour' ] && type(entry) == 'string')
            v[key] = ref(entry);
          else rewrite(entry);
        }
      }
    }
    for (let item in [ ...source, ...local ]) {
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
      rewrite(v);
    }
    rewrite(doc.endpoints);
  }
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
