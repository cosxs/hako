'use strict';
'require view';
'require form';
'require hako.fields as fields';
'require hako.profile as profiles';

return view.extend({
  load() { return profiles.read(); },
  render(profile) {
    const item = profile.items.find(s => s.kind === 'log');
    const log = item?.value || { disabled: false, level: 'warn', timestamp: true };
    const map = new form.JSONMap({ log: {} }, 'Hako · 内核设置');
    const section = map.section(form.NamedSection, 'log', 'log', '日志');
    const { add, read } = fields.bind(map, section, log);
    add(null, 'disabled', form.Flag);
    const levels = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'panic'];
    add(null, 'level', form.ListValue, null, fields.choices(levels), 'warn').rmempty = false;
    add(null, 'timestamp', form.Flag, null, null, true);
    this.handleSave = () => fields.submit(map, profile, () => profiles.edit('log', item, read(log)));
    return map.render();
  },
  handleSaveApply: null,
  handleReset() { window.location.reload(); }
});
