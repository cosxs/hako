'use strict';
'require baseclass';
'require request';

// Use LuCI's bandwidth template with sing-box rates, already in bytes/s.
async function load() {
  const response = await request.get(L.resource('svg/bandwidth.svg'), { cache: true });
  if (!response.ok) return null;
  const svg = E(response.text());
  return svg.querySelector('#rx') && svg.querySelector('#tx') ? svg : null;
}

function rate(value) {
  return value == null ? '—' : '%1024.2mB/s'.format(Math.round(value));
}

function bandwidth(svg) {
  const table = E('table', { class: 'table' });
  function series(id, label, color) {
    const current = E('td', { class: 'td left' }, '—');
    const average = E('td', { class: 'td left' }, '—');
    const peak = E('td', { class: 'td left' }, '—');
    table.append(E('tr', { class: 'tr' }, [
      E('td', { class: 'td right' }, E('strong', { style: 'border-bottom:2px solid ' + color }, label)),
      current, E('td', { class: 'td right' }, E('strong', {}, '平均')), average,
      E('td', { class: 'td right' }, E('strong', {}, '峰值')), peak
    ]));
    const line = svg?.querySelector('#' + id);
    return (values, scale) => {
      current.textContent = rate(values.at(-1));
      average.textContent = rate(values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null);
      peak.textContent = rate(values.length ? Math.max(...values) : null);
      if (!line) return;
      if (!values.length) return line.setAttribute('points', '');

      // Right-align short histories, leaving the unsampled part of the graph blank.
      const width = svg.clientWidth, height = svg.clientHeight;
      const start = 60 - values.length;
      const points = [width * start / 60 + ',' + height];
      let y;
      for (const [i, value] of values.entries()) {
        y = height * (1 - value / scale);
        points.push(width * (start + i) / 60 + ',' + y);
      }
      points.push(width + ',' + y, width + ',' + height);
      line.setAttribute('points', points.join(' '));
    };
  }
  const download = series('rx', '下载', 'blue');
  const upload = series('tx', '上传', 'green');
  const node = E('div', { class: 'cbi-section' }, [
    E('h3', {}, '实时带宽'),
    svg ? E('div', { style: 'height:300px;border:1px solid #000;background:#fff' }, svg)
      : E('p', {}, '无法加载 LuCI 带宽图表。'),
    E('div', { class: 'right' }, E('small', {}, '（最近 60 秒，每 1 秒刷新）')),
    table
  ]);

  function update(sample) {
    const up = sample?.up || [], down = sample?.down || [];
    const max = Math.max(0, ...up, ...down);
    const scale = Math.max(1024, 2 ** Math.ceil(Math.log2(max)));
    for (const percent of [25, 50, 75]) {
      const label = svg?.querySelector('#label_' + percent);
      if (label) label.textContent = up.length || down.length ? rate(scale * percent / 100) : '';
    }
    download(down, scale);
    upload(up, scale);
  }
  return { node, update };
}

return baseclass.extend({ load, bandwidth });
