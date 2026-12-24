'use strict';
'require view';
'require form';
'require poll';
'require hako.profile as api';
'require hako.fields as fields';

const limit = 256 * 1024;
const encoder = new TextEncoder();

// Offsets refer to bytes in today's file, independent of the display buffer.
function appendLog(previous, chunk) {
  const { content, size } = chunk;
  if (!Number.isSafeInteger(size) || size < 0 || typeof content !== 'string') throw new Error('日志响应不完整');
  if (previous && previous.size === size && !content) return previous;
  const delta = size - (previous?.size || 0);
  const fresh = !previous || delta < 0 || delta > limit || encoder.encode(content).length !== delta;
  const text = fresh ? content : previous.content + content;
  const raw = encoder.encode(text);
  if (raw.length <= limit) return { size, content: text };
  const start = raw.length - limit;
  const line = raw.indexOf(10, start);
  let offset = line < 0 ? start : line + 1;
  while ((raw[offset] & 0xc0) === 0x80) offset++;
  return { size, content: new TextDecoder().decode(raw.subarray(offset)) };
}

return view.extend({
  load() { return api.read('settings'); },
  async render(snapshot) {
    const old = snapshot.settings.logs || {};
    const map = new form.JSONMap({ logs: {} }, 'Hako · 运行日志');
    const section = map.section(form.NamedSection, 'logs', 'logs', '日志设置');
    const { add, get } = fields.bind(map, section, {
      auto_clean: old.auto_clean !== '0', retention_days: old.retention_days || '7'
    });
    add(null, 'auto_clean', form.Flag, null, null, false, '自动清理');
    const days = add(null, 'retention_days', form.Value, null, null, '7', '保留天数');
    days.rmempty = false;
    days.datatype = 'range(1,365)';

    this.handleSave = async () => {
      try {
        await map.parse();
        if (await api.settings(snapshot, { logs: { auto_clean: get('auto_clean'), retention_days: get('retention_days') } }))
          window.location.reload();
      } catch (error) { fields.notify(error); }
    };

    const output = E('textarea', { id: 'syslog', class: 'cbi-input-textarea', readonly: true,
      wrap: 'off', rows: 22, spellcheck: 'false', 'aria-label': '运行日志', placeholder: '没有新的日志' });
    const warning = E('p', { role: 'alert' });
    const source = E('select', { class: 'cbi-input-select', 'aria-label': '日志来源' }, [
      E('option', { value: 'app' }, '插件日志'), E('option', { value: 'core' }, '内核日志')
    ]);
    const buffers = {};
    let request = 0;
    async function refresh() {
      const name = source.value;
      const token = ++request;
      try {
        const chunk = await api.call('log_read', { name, offset: buffers[name]?.size || 0 });
        if (token !== request) return;
        warning.textContent = '';
        const next = appendLog(buffers[name], chunk);
        if (next === buffers[name]) return;
        const follow = output.scrollHeight - output.scrollTop - output.clientHeight < 24;
        buffers[name] = next;
        output.value = next.content;
        if (follow) output.scrollTop = output.scrollHeight;
      } catch (error) {
        if (token === request) warning.textContent = error.message;
      }
    }
    source.addEventListener('change', () => {
      output.value = buffers[source.value]?.content || '';
      output.scrollTop = output.scrollHeight;
      refresh();
    });
    const clear = fields.button('清空显示', () => {
      request++;
      buffers[source.value] = { size: buffers[source.value]?.size || 0, content: '' };
      output.value = '';
    }, 'neutral');
    poll.add(refresh, 3);
    return E('div', {}, [await map.render(), E('div', { class: 'cbi-section' }, [
      fields.actions(source, clear), warning, output, E('p', {}, '只显示当天的日志，每 3 秒刷新。清空显示不会删除日志文件。')
    ])]);
  },
  handleSaveApply: null,
  handleReset() { window.location.reload(); }
});
