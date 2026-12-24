'use strict';
'require baseclass';
'require form';
'require hako.form as fields';
'require hako.network as net';
'require hako.client as client';
'require hako.outbound as outbound';
'require hako.api as api';
'require hako.config as config';
'require hako.ui as controls';

const keyPattern = /^[A-Za-z0-9+/]{43}=$/;
function key(opt, required) {
  opt.rmempty = !required;
  opt.validate = (_, v) => (!required && !v) || keyPattern.test(v.trim()) || '请填写 Base64 编码的 32 字节密钥';
  return opt;
}

function peer(id, old) {
  const reserved = typeof old.reserved === 'string' && /^[a-zA-Z0-9+/]{4}$/.test(old.reserved)
    ? Array.from(atob(old.reserved), c => c.charCodeAt(0)) : old.reserved;
  const formData = fields.editor(id, { ...old, reserved: fields.list(reserved).join(', ') });
  const { add, number, read, get } = formData;
  add(null, 'tag');
  add(null, 'address').datatype = 'host';
  number(null, 'port', { max: 65535 });
  key(add(null, 'public_key'), true);
  key(add(null, 'pre_shared_key'), false).password = true;
  number(null, 'persistent_keepalive_interval', { max: 65535 });
  add(null, 'reserved').placeholder = '0, 0, 0';
  formData.value = () => {
    const next = read(old);
    const bytes = get('reserved').trim();
    if (bytes && bytes !== fields.list(reserved).join(', ')) {
      const parts = bytes.split(/[\s,]+/);
      if (parts.length !== 3 || parts.some(s => !/^\d+$/.test(s) || Number(s) > 255))
        throw new Error('reserved 需要 3 个 0 到 255 之间的整数');
      next.reserved = parts.map(Number);
    }
    return next;
  };
  return formData;
}

async function open(profile, item, draft) {
  const old = item?.value || { type: 'wireguard', tag: draft.tag, mtu: 1408 };
  const binding = fields.editor('wireguard', old, { basic: '基础', peers: '对等方', udp: 'UDP NAT', dial: '拨号字段' });
  const { add, number, get, section } = binding;
  if (!item) fields.typeOption(binding, draft.names, draft.change);
  outbound.name(binding, profile, item, true);
  add('basic', 'system', form.Flag);
  add('basic', 'name');
  number('basic', 'mtu', { fallback: '1408' });
  add('basic', 'address', form.DynamicList).rmempty = false;
  const secret = key(add('basic', 'private_key'), true);
  secret.password = true;
  const publicKey = E('input', { type: 'text', readonly: true, 'aria-label': '本机公钥', hidden: true });
  const copyKey = controls.button('复制公钥', async () => {
    publicKey.select();
    if (navigator.clipboard) await navigator.clipboard.writeText(publicKey.value);
    else if (!document.execCommand('copy')) throw new Error('请手动复制已选中的公钥');
  }, 'neutral');
  const clear = () => { publicKey.value = ''; publicKey.hidden = copyKey.hidden = true; };
  clear();
  secret.onchange = clear;
  const generate = controls.button('生成密钥', async () => {
    if (get('private_key')) throw new Error('请先清空已有私钥');
    const pair = await api.call('wireguard_keypair');
    if (!keyPattern.test(pair.private_key) || !keyPattern.test(pair.public_key)) throw new Error('无法生成密钥');
    if (get('private_key')) return;
    secret.getUIElement(binding.sid).setValue(pair.private_key);
    publicKey.value = pair.public_key;
    publicKey.hidden = copyKey.hidden = false;
  });
  section.taboption('basic', form.DummyValue, 'public_key', 'public_key').renderWidget =
    () => E('div', {}, [generate, ' ', publicKey, ' ', copyKey]);
  number('basic', 'listen_port', { max: 65535 });
  number('basic', 'workers', { max: Number.MAX_SAFE_INTEGER });
  add('basic', 'on_demand', form.Flag);
  const peers = await fields.collection(binding, 'peers', 'peers', '对等方', old.peers || [], peer,
    { describe: p => p.tag || p.address || '对等方' });
  net.udpNat(binding);
  const dial = client.dialFields(binding, profile, item);
  return binding.open(item ? '编辑 WireGuard 端点' : '添加端点', async () => {
    const next = binding.read(old);
    if (next.system) net.interfaceName(next.name);
    net.prefixes(next.address, true);
    next.peers = await peers();
    if (!next.peers.length) throw new Error('请至少添加一个对等方');
    for (const key of ['tag', 'public_key']) {
      const names = next.peers.map(p => p[key]).filter(Boolean);
      if (new Set(names).size !== names.length) throw new Error('对等方 ' + key + ' 重复');
    }
    dial(next);
    return config.save(profile, config.edit('endpoint', item, next, 'endpoint_' + Date.now()));
  });
}

return baseclass.extend({ open });
