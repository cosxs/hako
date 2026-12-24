'use strict';
'require baseclass';
'require dom';
'require ui';
'require hako.config as config';
'require hako.ui as controls';

// LuCI collapses inactive panes visually. Keep their controls out of the
// keyboard focus order as well, without disabling or clearing the inputs.
function syncVisibility(group) {
  function activate(active) {
    for (const pane of group.children) pane.hidden = pane !== active;
  }
  for (const pane of group.children)
    pane.addEventListener('cbi-tab-active', () => activate(pane));
  activate(group.querySelector(':scope > [data-tab-active="true"]'));
}

// Each tab owns its JSONMap and actions. LuCI's default view footer would
// parse every map, including hidden drafts and read-only profile sections.
async function render(snapshot, definitions) {
  const panes = definitions.map(([id, title, build]) => ({
    id, build, node: E('div', { 'data-tab': id, 'data-tab-title': title })
  }));
  const group = E('div', {}, panes.map(pane => pane.node));
  const root = E('div', {}, group);

  async function mount(pane) {
    const source = { ...snapshot, onSaved: (result, order) => refresh(pane, result, order) };
    const { map, save, updateDraft } = pane.build(source);
    const node = await map.render();
    node.id = 'cbi-hako-' + pane.id;
    pane.source = source;
    pane.updateDraft = updateDraft;
    dom.content(pane.node, node);
    if (save) {
      const action = (name, label, fn) => E('button', {
        type: 'button', class: 'cbi-button cbi-button-' + name, disabled: map.readonly || null,
        click: ui.createHandlerFn(null, fn)
      }, [label]);
      pane.node.append(E('div', { class: 'cbi-page-actions' }, [
        action('save', _('Save'), save), ' ', action('reset', _('Reset'), () => mount(pane))
      ]));
    }
  }

  async function refresh(saved, result, order) {
    // Sorting updates its table in place. All other edits can change references
    // in sibling tabs, so fetch one new snapshot for the whole page.
    const previous = snapshot.revision;
    if (order) snapshot.revision = result.revision;
    else {
      try { snapshot = await config.read(); }
      catch (error) {
        controls.notify(new Error('配置已保存，请刷新页面获取最新配置。'));
        return;
      }
    }
    await Promise.all(panes.map(pane => {
      if (!order && (pane === saved || !pane.node.querySelector('[data-changed="true"]')))
        return mount(pane);
      // Never promote an older draft across an external update or profile switch.
      if (pane.source.revision === previous && previous === result.previous &&
          snapshot.revision === result.revision && snapshot.name === pane.source.name) {
        pane.source.revision = snapshot.revision;
        if (!order) pane.updateDraft?.(snapshot);
      }
    }));
    ui.tabs.updateTabs(null, root);
  }

  await Promise.all(panes.map(mount));
  ui.tabs.initTabGroup(group.children);
  syncVisibility(group);
  return root;
}

return baseclass.extend({ render, syncVisibility });
