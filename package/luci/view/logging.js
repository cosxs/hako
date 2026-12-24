'use strict';
'require view';
'require form';
'require hako.form as fields';
'require hako.config as config';

return view.extend({
  load() { return config.read(); },
  render(profile) {
    const item = profile.items.find(s => s.kind === 'log');
    const log = item?.value || { disabled: false, level: 'warn', timestamp: true };
    const map = new form.JSONMap({ log: {} }, 'Hako · 内核设置');
    const section = map.section(form.NamedSection, 'log', 'log', '日志');
    const { add, read } = fields.bind(map, section, log);
    add(null, 'disabled', form.Flag);
    const levels = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'panic'];
    add(null, 'level', form.ListValue, { choices: fields.choices(levels), fallback: 'warn' }).rmempty = false;
    add(null, 'timestamp', form.Flag, { fallback: true });
    this.handleSave = () => fields.submit(map, profile, () => config.edit('log', item, read(log)));
    return map.render();
  },
  handleSaveApply: null,
  handleReset() { window.location.reload(); }
});
