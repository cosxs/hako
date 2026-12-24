'use strict';
'require baseclass';
'require form';
'require ui';

// Keep the modal open with the draft intact if validation or the RPC fails.
function show(title, body, submit, confirm = '保存') {
  const notice = E('div', { role: 'alert' });
  const cancel = E('button', { class: 'btn cbi-button', click: ui.hideModal }, submit ? '取消' : '关闭');
  const save = submit && E('button', {
    class: 'btn cbi-button ' + (['删除', '确认恢复'].includes(confirm) ? 'cbi-button-negative' : 'cbi-button-positive important'),
    click: ui.createHandlerFn(null, async () => {
      cancel.disabled = true;
      try {
        const changed = await submit();
        ui.hideModal();
        if (changed) window.location.reload();
      } catch (error) {
        notice.replaceChildren(E('p', { class: 'alert-message error' }, [error.message]));
      } finally {
        cancel.disabled = false;
      }
    })
  }, confirm);
  // A protocol switch replaces the open form. Deliver blur before LuCI
  // unregisters the outgoing widgets, while their validators can still run.
  const active = document.activeElement;
  if (active?.closest('#modal_overlay')) active.blur();
  ui.showModal(title, [body, notice, E('div', { class: 'button-row' }, save ? [cancel, ' ', save] : [cancel])], 'cbi-modal');
}

function notify(error) {
  ui.addNotification(null, E('p', {}, [error.message || String(error)]), 'error');
}

function button(title, method, variant = 'edit', disabled = false) {
  return E('button', {
    type: 'button', class: 'btn cbi-button cbi-button-' + variant, disabled: disabled || null,
    click: ui.createHandlerFn(null, async ev => {
      try { await method(ev); }
      catch (error) { notify(error); }
    })
  }, [title]);
}

function actions(...nodes) {
  return E('div', { class: 'cbi-section-create' }, nodes.filter(Boolean).flatMap(node => [node, ' ']));
}

// Additional actions use a native dropdown to avoid overflowing the table.
function menu(title, entries) {
  const select = E('select', { class: 'btn cbi-button cbi-button-neutral', 'aria-label': title }, [E('option', { value: '' }, '更多操作')]);
  const methods = entries.filter(Boolean);
  methods.forEach(([label], index) => select.append(E('option', { value: index + 1 }, [label])));
  select.addEventListener('change', async () => {
    const action = methods[Number(select.value) - 1];
    if (!action) return;
    select.value = '';
    select.disabled = true;
    try { await action[1](); }
    catch (error) { notify(error); }
    finally { select.disabled = false; }
  });
  return select;
}

function profileMap(profile, title, data = {}) {
  const map = new form.JSONMap(data, title);
  if (profile.readonly) {
    map.readonly = true;
    map.description = '远程配置只读，请先复制为本地配置。';
  }
  return map;
}

// LuCI's JSONMap stores flat sections. Row indices address this view only,
// while edits and references always use the native record's stable id.
function grid(map, key, title, items, columns, buttons, toolbar) {
  const section = map.section(form.GridSection, key, title);
  section.anonymous = true;
  const ids = items.map((_, i) => key + '_' + i);
  section.cfgsections = () => ids;
  const index = id => Number(id.slice(key.length + 1));
  for (const [i, [name, render]] of columns.entries()) {
    const option = section.option(form.DummyValue, 'cell_' + i, name);
    option.textvalue = id => {
      const value = render(items[index(id)]);
      return value instanceof Node ? value : E('span', {}, [value ?? '—']);
    };
  }
  section.renderRowActions = id => {
    const i = index(id);
    const actions = buttons(items[i], i).filter(Boolean);
    if (map.readonly) for (const node of actions) if (!node.runtime) node.disabled = true;
    return E('td', { class: 'td cbi-section-table-cell nowrap cbi-section-actions' }, E('div', {}, actions));
  };
  if (toolbar) section.renderSectionAdd = () => {
    const node = toolbar();
    if (map.readonly) for (const child of node.children) if (!child.runtime) child.disabled = true;
    return node;
  };
  return section;
}

// Runtime controls operate on the running core, even with a remote profile.
function runtime(node) {
  node.runtime = true;
  return node;
}

function header(map, content) {
  const section = map.section(form.NamedSection, 'header', 'header');
  section.render = () => content;
}

return baseclass.extend({ show, notify, button, actions, menu, grid, runtime, header, profileMap });
