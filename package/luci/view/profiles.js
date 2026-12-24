'use strict';
'require view';
'require form';
'require ui';
'require hako.profile as api';
'require hako.fields as fields';

const { button, actions, show } = fields;
const names = { create: '从默认模板新建', remote: '添加远程配置', import: '导入配置', copy: '复制为本地配置', rename: '重命名' };

function parse(text) {
  const doc = JSON.parse(text);
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('请填写 sing-box JSON 对象');
  return doc;
}

async function nameDialog(data, method, item, file) {
  const initial = method === 'rename' ? item.title : method === 'copy' ? item.title + ' 副本' : file?.name.replace(/\.json$/i, '') || '';
  const content = file ? (await file.text()).replace(/^\uFEFF/, '') : '';
  if (file) parse(content);
  const { add, get, section, open } = fields.editor('profile', { title: initial });
  const title = add(null, 'title', form.Value, null, null, '', '配置名');
  title.rmempty = false;
  title.validate = (_, v) => !!v.trim() && !data.profiles.some(p =>
    (method !== 'rename' || p.name !== item.name) && p.title === v.trim()) || '请填写唯一的配置名';
  if (method === 'remote') {
    const url = add(null, 'url', form.Value, null, null, '', '配置地址');
    url.rmempty = false;
    url.validate = (_, value) => /^https?:\/\/[^/\s?#]+\S*$/.test(value.trim()) || '请输入 HTTP 或 HTTPS 地址';
    const hours = add(null, 'interval', form.Value, null, null, '24', '更新间隔');
    hours.rmempty = false;
    hours.datatype = 'uinteger';
    hours.description = '小时，0 为手动更新';
  }
  if (file || method === 'remote')
    section.description = '仅使用可信来源。本机设置会覆盖入站、日志、API 和缓存。其他服务、规则和路径随配置生效。';
  return open(names[method], async () => {
    const title = get('title').trim();
    if (method === 'remote') {
      await api.download('profile_remote', { title, url: get('url').trim(), interval: get('interval') + 'h' });
    } else {
      const args = { revision: data.revision, title };
      if (file) args.content = content;
      if (method === 'copy') args.source = item.name;
      if (method === 'rename') args.profile = item.name;
      await api.write('profile_' + method, args);
    }
    return true;
  });
}

function download(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const a = E('a', { href: url, download: name + '.json' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function documentDialog(item, kind, incoming) {
  const profile = item.name;
  const device = kind === 'device';
  const generated = kind === 'preview' || kind === 'runtime';
  const readonly = generated || (!device && item.type === 'remote');
  const response = generated ? await api.call('config_' + kind, { profile }) : await api.call('profile_export', { profile, device });
  if (typeof response.content !== 'string') throw new Error('未能读取配置内容');
  const title = { raw: '原始配置', device: '本机配置', preview: '配置预览', runtime: '实际运行' }[kind];
  const text = E('textarea', { class: 'cbi-input-textarea', rows: 24, wrap: 'off', spellcheck: 'false',
    readonly: readonly || null, 'aria-label': 'sing-box JSON', autocomplete: 'off' });
  text.value = response.content;
  const controls = actions(button('导出 JSON', () => download(device ? 'sing-box' : item.title + (generated ? '-' + kind : ''), text.value)));
  const body = E([], {}, [
    E('p', {}, [device ? '所有配置共享本机设置。' : item.title, '　导出的 JSON 可能包含节点凭据和 API 密钥。']),
    controls, text
  ]);
  if (response.warnings) controls.before(E('pre', {}, [response.warnings]));
  if (!generated) {
    const doc = parse(response.content);
    if (incoming) {
      const taken = new Set((doc.inbounds || []).map(v => v.tag));
      const added = incoming.filter(v => !v.tag || !taken.has(v.tag));
      if (!added.length) throw new Error('同名入站已存在，请在本机配置中手动调整');
      doc.inbounds = [...(doc.inbounds || []), ...added];
      text.value = JSON.stringify(doc, null, 2);
      controls.before(E('p', {}, '已将未重名的入站加入本机草稿。请确认监听地址和端口。'));
    }
    if (!device) {
      if (readonly) controls.before(E('p', {}, '远程配置只读，编辑前请先复制为本地配置。'));
      if (!(doc.route?.rules || []).some(r => r.action === 'hijack-dns')) {
        controls.before(E('p', {}, '未找到 hijack-dns 规则，请检查 DNS 接管。'));
        if (!readonly) controls.append(' ', button('补齐到草稿', () => {
          const draft = parse(text.value);
          draft.route ??= {};
          draft.route.rules ??= [];
          if (draft.route.rules.some(r => r.action === 'hijack-dns')) return;
          if (draft.route.rules[0]?.action !== 'sniff') draft.route.rules.unshift({ action: 'sniff' });
          draft.route.rules.splice(1, 0, { protocol: ['dns'], action: 'hijack-dns' });
          text.value = JSON.stringify(draft, null, 2);
        }));
      }
      const extra = (doc.inbounds || []).filter(v => v.type !== 'tun' && v.tag !== 'dns-in');
      if (extra.length) controls.append(' ', button('复制入站到本机草稿', async () => {
        if (text.value !== response.content) throw new Error('请先保存当前草稿。');
        const current = await api.call('profile_list');
        await documentDialog({ name: current.profile }, 'device', extra);
      }));
    }
  }
  show(title, body, readonly ? null : async () => {
    if (text.value === response.content) return false;
    parse(text.value);
    if (!response.revision) throw new Error('请重新读取配置');
    await api.write('config_save', { scope: kind, profile, revision: response.revision, content: text.value });
    return true;
  }, '检查并保存');
}

return view.extend({
  load() { return api.call('profile_list'); },
  async render(data) {
    const map = new form.JSONMap({}, 'Hako · 配置文件');
    const file = E('input', { type: 'file', hidden: true, accept: '.json,application/json,text/plain' });
    file.addEventListener('change', () => {
      const selected = file.files[0];
      file.value = '';
      if (selected) nameDialog(data, 'import', null, selected).catch(fields.notify);
    });
    const methods = {
      raw: '原始配置', preview: '配置预览', runtime: '实际运行', copy: '复制为本地配置',
      rename: '重命名', update: '更新远程配置', remove: '删除'
    };
    function menu(item) {
      const select = E('select', { class: 'btn cbi-button cbi-button-neutral', 'aria-label': '配置操作 ' + item.title },
        [E('option', { value: '' }, '更多操作')]);
      for (const [key, label] of Object.entries(methods)) {
        if ((key === 'update' && item.type !== 'remote') || (key === 'remove' && data.profile === item.name)) continue;
        select.append(E('option', { value: key }, [label]));
      }
      select.addEventListener('change', ui.createHandlerFn(null, async () => {
        const key = select.value;
        select.value = '';
        try {
          if (key === 'copy' || key === 'rename') await nameDialog(data, key, item);
          else if (key === 'update') {
            await api.download('profile_refresh', { profile: item.name });
            window.location.reload();
          } else if (key === 'remove') {
            show('删除配置', E('p', {}, ['确定删除「' + item.title + '」吗？']),
              () => api.write('profile_delete', { profile: item.name, revision: data.revision }), '删除');
          } else if (key) await documentDialog(item, key);
        } catch (error) { fields.notify(error); }
      }));
      return select;
    }
    fields.grid(map, 'profiles', '配置文件', data.profiles, [
      ['名称', p => p.title], ['来源', p => p.type === 'remote' ? '远程' : '本地'],
      ['描述', p => p.summary && [p.summary.rules + ' 条规则', p.summary.nodes + ' 个节点', p.summary.subscriptions + ' 个订阅'].join('，')]
    ], item => [
      button(item.name === data.profile ? '使用中' : '应用', async () => {
        await api.write('profile_use', { profile: item.name, revision: data.revision });
        window.location.reload();
      }, 'apply', data.profile === item.name),
      button(item.type === 'remote' ? '查看' : '编辑', () => documentDialog(item, 'raw')),
      menu(item)
    ], () => E('div', {}, [
      actions(button(names.create, () => nameDialog(data, 'create'), 'add'),
        button('导入 JSON 文件', () => file.click(), 'add')),
      actions(button(names.remote, () => nameDialog(data, 'remote'), 'add'),
        button('本机配置', () => documentDialog({ name: data.profile }, 'device')))
    ]));
    const node = await map.render();
    node.append(E('div', { hidden: true }, [file]));
    return node;
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
