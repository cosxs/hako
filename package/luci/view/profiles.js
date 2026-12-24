'use strict';
'require view';
'require form';
'require poll';
'require hako.form as fields';
'require hako.api as api';
'require hako.ui as controls';

const { button, actions, show } = controls;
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
  const title = add(null, 'title', form.Value, { title: '配置名' });
  title.rmempty = false;
  title.validate = (_, v) => !!v.trim() && !data.profiles.some(p =>
    (method !== 'rename' || p.name !== item.name) && p.title === v.trim()) || '请填写唯一的配置名';
  if (method === 'remote') {
    const url = add(null, 'url', form.Value, { title: '配置地址' });
    url.rmempty = false;
    url.validate = (_, value) => /^https?:\/\/[^/\s?#]+\S*$/.test(value.trim()) || '请输入 HTTP 或 HTTPS 地址';
    const hours = add(null, 'interval', form.Value, { fallback: '24', title: '更新间隔' });
    hours.rmempty = false;
    hours.datatype = 'uinteger';
    hours.description = '小时，0 为手动更新';
  }
  if (file || method === 'remote')
    section.description = '仅使用可信来源。应用配置会同时切换入站、服务、API、日志和缓存设置，请先检查监听地址及文件路径。';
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

function jsonField(content, readonly, label) {
  const text = E('textarea', { class: 'cbi-input-textarea', rows: 24, wrap: 'off', spellcheck: 'false',
    readonly: readonly || null, 'aria-label': label, autocomplete: 'off', style: 'width:100%' });
  text.value = content;
  return text;
}

function runningConfig(profiles) {
  const title = E('h3', {}, '当前运行配置');
  const body = E('div', {}, '正在读取…');
  let current;
  function clear(message) {
    current = null;
    title.textContent = '当前运行配置';
    body.textContent = message;
  }
  poll.add(async () => {
    try {
      const status = await api.call('apply_status');
      const profile = status.running_profile;
      if (!status.running || !profile) return clear('sing-box 未运行');
      const key = [profile, status.applied_generation, status.core_pid].join('/');
      if (current === key) return;
      const { content } = await api.call('config_runtime', { profile });
      if (typeof content !== 'string') return clear('无法读取当前运行配置');
      const name = profiles.find(p => p.name === profile)?.title || profile;
      title.textContent = '当前运行配置 · ' + name;
      body.replaceChildren(jsonField(content, true, '当前运行配置 JSON'));
      current = key;
    } catch (error) {
      clear(error.code === 'not_running' ? '当前无运行配置' : '无法读取当前运行配置');
    }
  }, 5);
  return E('div', { class: 'cbi-section' }, [title, body]);
}

async function documentDialog(item, kind) {
  const profile = item.name;
  const generated = kind === 'preview' || kind === 'runtime';
  const readonly = generated || item.type === 'remote';
  const response = generated ? await api.call('config_' + kind, { profile }) : await api.call('profile_export', { profile });
  if (typeof response.content !== 'string') throw new Error('未能读取配置内容');
  const title = { raw: readonly ? '查看配置文件' : '编辑配置文件', preview: '配置预览', runtime: '实际运行' }[kind];
  const text = jsonField(response.content, readonly, 'sing-box JSON');
  const controls = actions(button('导出 JSON', () => download(item.title + (generated ? '-' + kind : ''), text.value)));
  const body = E([], {}, [
    E('p', {}, [item.title, '　导出的 JSON 可能包含节点凭据和 API 密钥。']),
    controls, text
  ]);
  if (response.warnings) controls.before(E('pre', {}, [response.warnings]));
  if (!generated) {
    const doc = parse(response.content);
    if (readonly) controls.before(E('p', {}, '远程配置只读，编辑前请先复制为本地配置。'));
    const takeover = doc.inbounds?.some(v => v.type === 'tun' && v.auto_route && v.dns_mode !== 'disabled');
    if (takeover && !doc.route?.rules?.some(r => r.action === 'hijack-dns')) {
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
    const map = new form.JSONMap({});
    const file = E('input', { type: 'file', hidden: true, accept: '.json,application/json,text/plain' });
    file.addEventListener('change', () => {
      const selected = file.files[0];
      file.value = '';
      if (selected) nameDialog(data, 'import', null, selected).catch(controls.notify);
    });
    async function refresh(item) {
      await api.download('profile_refresh', { profile: item.name });
      window.location.reload();
    }
    function remove(item) {
      show('删除配置', E('p', {}, ['确定删除「' + item.title + '」吗？']),
        () => api.write('profile_delete', { profile: item.name, revision: data.revision }), '删除');
    }
    function menu(item) {
      return controls.menu('配置操作 ' + item.title, [
        ['配置预览', () => documentDialog(item, 'preview')],
        ['实际运行', () => documentDialog(item, 'runtime')],
        ['复制为本地配置', () => nameDialog(data, 'copy', item)],
        ['重命名', () => nameDialog(data, 'rename', item)],
        item.type === 'remote' && ['更新远程配置', () => refresh(item)],
        data.profile !== item.name && ['删除', () => remove(item)]
      ]);
    }
    controls.grid(map, 'profiles', '配置文件', data.profiles, [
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
      actions(button(names.remote, () => nameDialog(data, 'remote'), 'add'))
    ]));
    const node = await map.render();
    node.append(E('div', { hidden: true }, [file]));
    if (L.hasViewPermission()) node.append(runningConfig(data.profiles));
    return node;
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
