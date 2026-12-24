'use strict';
'require view';

return view.extend({
  render() {
    return E('div', { class: 'cbi-map' }, [
      E('h2', {}, 'Hako · 运行状态'),
      E('p', {}, '运行状态页待设计。')
    ]);
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
