'use strict';
'require view';
'require hako.form as fields';
'require hako.outbound as outbound';
'require hako.wireguard as wg';
'require hako.tailscale as ts';
'require hako.config as config';
'require hako.ui as controls';

return view.extend({
  load() { return config.read(); },
  render(profile) {
    const map = controls.profileMap(profile);
    const endpoints = profile.items.filter(s => s.kind === 'endpoint');
    const names = { wireguard: 'WireGuard', tailscale: 'Tailscale' };
    function add(type = 'wireguard', tag = '') {
      return (type === 'wireguard' ? wg : ts).open(profile, null, { names, tag, change: add });
    }
    const { button } = controls;
    controls.grid(map, 'endpoints', '端点', endpoints, [
      ['名称', s => s.value.tag], ['类型', s => names[s.value.type] || s.value.type],
      ['地址或主机名', s => s.value.type === 'wireguard' ? fields.list(s.value.address).join(', ') : s.value.hostname || '系统主机名'],
      ['状态', s => s.extra.enabled ? '启用' : '停用']
    ], s => [
      names[s.value.type] && button('编辑', () => (s.value.type === 'wireguard' ? wg : ts).open(profile, s)),
      s.value.type === 'tailscale' && controls.runtime(button('登录与状态', () => ts.session(profile, s), 'neutral', !s.extra.enabled)),
      button(s.extra.enabled ? '停用' : '启用', () => outbound.toggle(profile, s), 'neutral'),
      button('删除', () => outbound.remove(profile, s, '端点'), 'remove')
    ], () => controls.actions(
      button(_('Add'), () => add(), 'add')
    ));
    return map.render();
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
