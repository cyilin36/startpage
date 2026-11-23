/**
 * 插件设置面板：集中展示各插件在 `data.settings` 中的设置项。
 *
 * 每个插件一个分栏：名称、生效开关、设置数据（JSON 编辑）与保存按钮；
 * 关联插件不存在时标记为孤立项，并提供删除入口。设置数据由插件写入，
 * 用户在此统一查看与启停。
 */
import type { HostState, PluginConfig, PluginSettingsEntryView } from '@shared';
import type { Panel, UiContext } from '../context';
import { el, messageOf, setBusy } from '../dom';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function statusNode(): HTMLElement {
  const node = el('span', 'sp-muted');
  node.dataset.role = 'entry-status';
  node.setAttribute('role', 'status');
  return node;
}

export function createPluginSettingsPanel(ctx: UiContext): Panel {
  const { host } = ctx;
  const element = el('div', 'sp-panel sp-plugin-settings');

  const head = el('div', 'sp-panel-head');
  const headText = el('div');
  headText.append(
    el('h3', 'sp-panel-title', '插件设置'),
    el(
      'p',
      'sp-panel-desc',
      '集中管理各插件存入设置数据的内容。关闭开关后该项设置不生效；关联插件不存在时显示为孤立项，可删除。',
    ),
  );
  head.append(headText);

  const body = el('div', 'sp-plugin-settings-body');
  body.dataset.role = 'plugin-settings-list';
  element.append(head, body);

  function renderEntry(entry: PluginSettingsEntryView): HTMLElement {
    const card = el('section', 'sp-settings-card');
    card.dataset.settingsId = entry.pluginId;

    const cardHead = el('div', 'sp-settings-head');
    const title = el('div', 'sp-settings-title');
    title.append(
      el('strong', undefined, entry.name),
      el('code', 'sp-chip', entry.pluginId),
    );
    if (!entry.exists) {
      const orphan = el('span', 'sp-badge sp-badge-warn', '孤立');
      orphan.title = '关联插件不存在，可删除该设置项';
      title.appendChild(orphan);
    } else if (!entry.pluginEnabled) {
      title.appendChild(el('span', 'sp-badge sp-badge-muted', '插件已禁用'));
    }
    cardHead.appendChild(title);

    const toggleLabel = el('label', 'sp-switch');
    const toggle = el('input', 'sp-switch-input');
    toggle.type = 'checkbox';
    toggle.checked = entry.enabled;
    toggle.disabled = !entry.exists;
    toggle.dataset.action = 'settings-enabled';
    toggle.setAttribute('aria-label', `启用设置：${entry.name}`);
    const slider = el('span', 'sp-switch-slider');
    const toggleText = el('span', undefined, entry.enabled ? '设置生效' : '设置不生效');
    toggle.addEventListener('change', () => {
      const next = toggle.checked;
      toggleText.textContent = next ? '设置生效' : '设置不生效';
      void host
        .setPluginSettingsEnabled(entry.pluginId, next)
        .then(() => ctx.refresh())
        .catch((error: unknown) => {
          toggle.checked = !next;
          toggleText.textContent = !next ? '设置生效' : '设置不生效';
          ctx.toast(`更新设置开关失败：${messageOf(error)}`, 'error');
        });
    });
    toggleLabel.append(toggle, slider, toggleText);
    if (entry.exists) cardHead.appendChild(toggleLabel);

    card.appendChild(cardHead);

    const editorLabel = el('label', 'sp-label', '设置数据（JSON 对象）');
    const editorId = `sp-settings-data-${entry.pluginId}`;
    editorLabel.htmlFor = editorId;
    const editor = el('textarea', 'sp-textarea sp-textarea-sm');
    editor.id = editorId;
    editor.dataset.role = 'settings-data';
    editor.spellcheck = false;
    editor.value = JSON.stringify(entry.data, null, 2);
    editor.disabled = !entry.exists;
    card.append(editorLabel, editor);

    const actions = el('div', 'sp-row sp-settings-actions');
    const status = statusNode();
    const save = el('button', 'sp-btn sp-btn-sm sp-btn-primary', '保存');
    save.type = 'button';
    save.dataset.action = 'save-settings-data';
    save.disabled = !entry.exists;
    save.addEventListener('click', () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(editor.value || '{}');
      } catch (error) {
        status.textContent = `JSON 解析失败：${messageOf(error)}`;
        return;
      }
      if (!isPlainObject(parsed)) {
        status.textContent = '设置数据必须是 JSON 对象';
        return;
      }
      setBusy(save, true, '保存中…');
      status.textContent = '';
      void host
        .setPluginSettingsData(entry.pluginId, parsed as PluginConfig)
        .then(() => {
          status.textContent = '已保存';
          ctx.toast('设置已保存', 'success');
          ctx.refresh();
        })
        .catch((error: unknown) => {
          status.textContent = `保存失败：${messageOf(error)}`;
        })
        .finally(() => setBusy(save, false));
    });
    actions.append(save);

    if (!entry.exists) {
      const remove = el('button', 'sp-btn sp-btn-sm sp-btn-danger', '删除孤立设置');
      remove.type = 'button';
      remove.dataset.action = 'delete-settings';
      remove.addEventListener('click', () => {
        void (async () => {
          const confirmed = await ctx.confirm({
            title: '删除孤立设置',
            message: `插件「${entry.name}」（${entry.pluginId}）不存在，确认删除其设置项？此操作不可撤销。`,
            confirmLabel: '删除',
            danger: true,
          });
          if (!confirmed) return;
          try {
            await host.deletePluginSettings(entry.pluginId);
            ctx.toast('孤立设置已删除', 'success');
            ctx.refresh();
          } catch (error) {
            ctx.toast(`删除失败：${messageOf(error)}`, 'error');
          }
        })();
      });
      actions.appendChild(remove);
    }

    actions.appendChild(status);
    card.appendChild(actions);
    return card;
  }

  function refresh(state: HostState): void {
    body.replaceChildren();
    const entries = state.settings?.entries ?? [];
    if (entries.length === 0) {
      const empty = el('div', 'sp-empty', '当前没有插件设置项。');
      empty.dataset.role = 'plugin-settings-empty';
      body.appendChild(empty);
      return;
    }
    for (const entry of entries) body.appendChild(renderEntry(entry));
  }

  return { element, refresh, activate: refresh };
}
