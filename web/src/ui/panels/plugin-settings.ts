/**
 * 插件设置面板：按插件分栏，按插件声明的设置契约渲染图形化表单。
 *
 * 数据流：插件在清单 `settings` 中声明契约 → 核心把它传给本面板 →
 * 面板渲染表单 → 保存时按点路径写回 `pluginSettings[id].data`。
 * 插件也可通过 `ctx.data.settings` 自行读写同一份数据。
 */
import {
  cloneSettingsData,
  coerceFieldValue,
  defaultFieldValue,
  isHexColor,
  readFieldValue,
  readFileFieldValue,
  setSettingValue,
} from '@shared';
import type {
  HostState,
  PluginConfig,
  PluginSettingsEntryView,
  SettingsField,
  SettingsFileValue,
} from '@shared';
import type { Panel, UiContext } from '../context';
import { el, messageOf, setBusy } from '../dom';

interface FieldControl {
  node: HTMLElement;
  field: SettingsField;
  read(): unknown;
  setDefault(): void;
}

function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(2)} MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** 读取为设置文件值：内容以 base64 data URL 保存，不设体积限制。 */
function readFileAsSettingValue(file: File): Promise<SettingsFileValue> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string' || !result.startsWith('data:')) {
        reject(new Error('无法读取文件内容'));
        return;
      }
      resolve({
        name: file.name || '未命名文件',
        type: file.type || '',
        size: file.size,
        dataUrl: result,
      });
    };
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

function badge(text: string, tone: 'warn' | 'muted' | 'info'): HTMLElement {
  const node = el('span', `sp-badge sp-badge-${tone}`, text);
  return node;
}

function renderField(field: SettingsField, data: PluginConfig): FieldControl {
  const wrapper = el('div', 'sp-field');
  wrapper.dataset.fieldKey = field.key;

  const label = el('label', 'sp-field-label', field.label);
  const controlId = `sp-field-${field.key.replace(/[^A-Za-z0-9_-]/g, '-')}`;
  label.htmlFor = controlId;
  wrapper.appendChild(label);
  if (field.description) {
    const desc = el('p', 'sp-field-desc', field.description);
    wrapper.appendChild(desc);
  }
  const control = el('div', 'sp-field-control');
  wrapper.appendChild(control);

  let read: () => unknown;
  let setDefault: () => void;
  const current = readFieldValue(data, field);

  switch (field.type) {
    case 'boolean': {
      const switchLabel = el('label', 'sp-switch');
      const input = el('input', 'sp-switch-input');
      input.type = 'checkbox';
      input.id = controlId;
      input.checked = Boolean(current);
      const slider = el('span', 'sp-switch-slider');
      const text = el('span', undefined, input.checked ? '开启' : '关闭');
      input.addEventListener('change', () => {
        text.textContent = input.checked ? '开启' : '关闭';
      });
      switchLabel.append(input, slider, text);
      control.appendChild(switchLabel);
      read = () => input.checked;
      setDefault = () => {
        input.checked = Boolean(defaultFieldValue(field));
        text.textContent = input.checked ? '开启' : '关闭';
      };
      break;
    }
    case 'select': {
      const select = el('select', 'sp-select');
      select.id = controlId;
      for (const option of field.options ?? []) {
        const node = el('option', undefined, option.label);
        node.value = option.value;
        select.appendChild(node);
      }
      select.value = String(current);
      if (select.value !== String(current)) select.value = field.options?.[0]?.value ?? '';
      control.appendChild(select);
      read = () => select.value;
      setDefault = () => {
        select.value = String(defaultFieldValue(field));
      };
      break;
    }
    case 'number':
    case 'range': {
      if (field.type === 'range') {
        const row = el('div', 'sp-range-row');
        const input = el('input', 'sp-range');
        input.type = 'range';
        input.id = controlId;
        if (field.min !== undefined) input.min = String(field.min);
        if (field.max !== undefined) input.max = String(field.max);
        if (field.step !== undefined) input.step = String(field.step);
        input.value = String(current);
        const output = el('output', 'sp-range-value', String(current));
        input.addEventListener('input', () => {
          output.textContent = input.value;
        });
        row.append(input, output);
        control.appendChild(row);
        read = () => Number(input.value);
        setDefault = () => {
          input.value = String(defaultFieldValue(field));
          output.textContent = input.value;
        };
        break;
      }
      const input = el('input', 'sp-input');
      input.type = 'number';
      input.id = controlId;
      if (field.min !== undefined) input.min = String(field.min);
      if (field.max !== undefined) input.max = String(field.max);
      if (field.step !== undefined) input.step = String(field.step);
      input.value = String(current);
      control.appendChild(input);
      read = () => (input.value.trim() === '' ? Number.NaN : Number(input.value));
      setDefault = () => {
        input.value = String(defaultFieldValue(field));
      };
      break;
    }
    case 'textarea': {
      const textarea = el('textarea', 'sp-textarea');
      textarea.id = controlId;
      textarea.rows = field.rows ?? 4;
      if (field.placeholder) textarea.placeholder = field.placeholder;
      if (field.maxLength !== undefined) textarea.maxLength = field.maxLength;
      textarea.value = String(current);
      control.appendChild(textarea);
      read = () => textarea.value;
      setDefault = () => {
        textarea.value = String(defaultFieldValue(field));
      };
      break;
    }
    case 'color': {
      const row = el('div', 'sp-color-row');
      const swatch = el('span', 'sp-color-swatch');
      swatch.style.setProperty('background', String(current) || 'transparent');
      const input = el('input', 'sp-input');
      input.type = 'text';
      input.id = controlId;
      if (field.placeholder) input.placeholder = field.placeholder;
      input.value = String(current);
      input.addEventListener('input', () => {
        swatch.style.setProperty('background', input.value || 'transparent');
      });
      let picker: HTMLInputElement | null = null;
      if (isHexColor(String(current)) || !String(current)) {
        picker = el('input', 'sp-color-picker');
        picker.type = 'color';
        picker.setAttribute('aria-label', `${field.label} 颜色选择器`);
        picker.value = isHexColor(input.value) ? input.value : '#000000';
        picker.addEventListener('input', () => {
          input.value = picker!.value;
          swatch.style.setProperty('background', input.value);
        });
      }
      row.append(swatch, input);
      if (picker) row.appendChild(picker);
      control.appendChild(row);
      read = () => input.value;
      setDefault = () => {
        input.value = String(defaultFieldValue(field));
        swatch.style.setProperty('background', input.value || 'transparent');
      };
      break;
    }
    case 'file': {
      const multiple = Boolean(field.multiple);
      const initial = readFileFieldValue(data, field);
      let selected: SettingsFileValue[] = multiple
        ? Array.isArray(initial)
          ? initial
          : []
        : initial && !Array.isArray(initial)
          ? [initial]
          : [];

      const box = el('div', 'sp-file-box');
      const list = el('div', 'sp-file-list');
      const actions = el('div', 'sp-file-actions');
      const input = el('input', 'sp-file-input');
      input.type = 'file';
      input.id = controlId;
      input.tabIndex = -1;
      input.multiple = multiple;
      if (field.accept) input.accept = field.accept;

      const pick = el('button', 'sp-btn sp-btn-sm', '选择文件');
      pick.type = 'button';
      pick.dataset.action = 'pick-file';
      const clear = el('button', 'sp-btn sp-btn-sm sp-btn-danger', '清空');
      clear.type = 'button';
      clear.dataset.action = 'clear-files';
      const status = el('span', 'sp-muted');
      status.setAttribute('role', 'status');

      const updateView = (): void => {
        list.replaceChildren();
        for (const [index, file] of selected.entries()) {
          const item = el('div', 'sp-file-item');
          item.appendChild(el('span', 'sp-file-name', file.name));
          item.appendChild(
            el('span', 'sp-file-meta', `${file.type || '未知类型'} · ${formatFileSize(file.size)}`),
          );
          const remove = el('button', 'sp-btn sp-btn-sm', '移除');
          remove.type = 'button';
          remove.dataset.action = 'remove-file';
          remove.addEventListener('click', () => {
            selected = selected.filter((_, current) => current !== index);
            updateView();
          });
          item.appendChild(remove);
          list.appendChild(item);
        }
        clear.hidden = selected.length === 0;
        pick.textContent = multiple
          ? '添加文件'
          : selected.length > 0
            ? '更换文件'
            : '选择文件';
      };

      pick.addEventListener('click', () => input.click());
      clear.addEventListener('click', () => {
        selected = [];
        input.value = '';
        status.textContent = '';
        updateView();
      });
      input.addEventListener('change', () => {
        void (async () => {
          const files = Array.from(input.files ?? []);
          if (files.length === 0) return;
          status.textContent = '读取中…';
          try {
            const values: SettingsFileValue[] = [];
            for (const file of files) values.push(await readFileAsSettingValue(file));
            const last = values[values.length - 1];
            selected = multiple ? [...selected, ...values] : last ? [last] : [];
            status.textContent = '';
          } catch (error) {
            status.textContent = `读取失败：${messageOf(error)}`;
          }
          input.value = '';
          updateView();
        })();
      });

      updateView();
      actions.append(pick, clear, status);
      box.append(list, actions, input);
      control.appendChild(box);
      read = () =>
        multiple ? selected.map((file) => ({ ...file })) : selected[0] ? { ...selected[0] } : null;
      setDefault = () => {
        selected = [];
        input.value = '';
        status.textContent = '';
        updateView();
      };
      break;
    }
    default: {
      const input = el('input', 'sp-input');
      input.type = 'text';
      input.id = controlId;
      if (field.placeholder) input.placeholder = field.placeholder;
      if (field.maxLength !== undefined) input.maxLength = field.maxLength;
      input.value = String(current);
      control.appendChild(input);
      read = () => input.value;
      setDefault = () => {
        input.value = String(defaultFieldValue(field));
      };
      break;
    }
  }

  return { node: wrapper, field, read, setDefault };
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
      '按插件分栏，依据插件声明的设置契约渲染表单。',
    ),
  );
  head.append(headText);

  const layout = el('div', 'sp-settings-layout');
  const nav = el('nav', 'sp-settings-nav');
  nav.setAttribute('role', 'tablist');
  nav.setAttribute('aria-orientation', 'vertical');
  nav.setAttribute('aria-label', '插件设置分栏');
  const main = el('div', 'sp-settings-main');
  main.setAttribute('role', 'tabpanel');
  layout.append(nav, main);
  element.append(head, layout);

  let selectedId: string | null = null;

  function ensureSelection(entries: readonly PluginSettingsEntryView[]): PluginSettingsEntryView | null {
    if (entries.length === 0) return null;
    const current = entries.find((entry) => entry.pluginId === selectedId);
    if (current) return current;
    const fallback = entries.find((entry) => entry.exists) ?? entries[0] ?? null;
    selectedId = fallback ? fallback.pluginId : null;
    return fallback;
  }

  function renderNav(entries: readonly PluginSettingsEntryView[]): void {
    nav.replaceChildren();
    for (const entry of entries) {
      const button = el('button', 'sp-settings-nav-item');
      button.type = 'button';
      button.dataset.settingsNav = entry.pluginId;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', String(entry.pluginId === selectedId));
      button.classList.toggle('sp-settings-nav-active', entry.pluginId === selectedId);

      const name = el('span', 'sp-settings-nav-name', entry.name);
      button.appendChild(name);
      if (!entry.exists) button.appendChild(badge('孤立', 'warn'));
      else if (!entry.enabled) button.appendChild(badge('未生效', 'muted'));
      if (!entry.schema) button.appendChild(badge('无契约', 'info'));

      button.addEventListener('click', () => {
        selectedId = entry.pluginId;
        const state = host.getState();
        render(state);
      });
      nav.appendChild(button);
    }
  }

  function renderHeader(entry: PluginSettingsEntryView): HTMLElement {
    const header = el('div', 'sp-settings-card-head');
    const title = el('div', 'sp-settings-title');
    title.append(el('strong', undefined, entry.name), el('code', 'sp-chip', entry.pluginId));
    if (!entry.exists) title.appendChild(badge('孤立', 'warn'));
    else if (!entry.pluginEnabled) title.appendChild(badge('插件已禁用', 'muted'));
    header.appendChild(title);

    if (entry.exists) {
      const switchLabel = el('label', 'sp-switch');
      const input = el('input', 'sp-switch-input');
      input.type = 'checkbox';
      input.checked = entry.enabled;
      input.dataset.action = 'settings-enabled';
      input.setAttribute('aria-label', `启用设置：${entry.name}`);
      const slider = el('span', 'sp-switch-slider');
      const text = el('span', undefined, entry.enabled ? '设置生效' : '设置不生效');
      input.addEventListener('change', () => {
        const next = input.checked;
        text.textContent = next ? '设置生效' : '设置不生效';
        void host
          .setPluginSettingsEnabled(entry.pluginId, next)
          .then(() => ctx.refresh())
          .catch((error: unknown) => {
            input.checked = !next;
            text.textContent = !next ? '设置生效' : '设置不生效';
            ctx.toast(`更新设置开关失败：${messageOf(error)}`, 'error');
          });
      });
      switchLabel.append(input, slider, text);
      header.appendChild(switchLabel);
    }
    return header;
  }

  function renderOrphan(entry: PluginSettingsEntryView): HTMLElement {
    const box = el('div', 'sp-settings-notice');
    box.append(
      el('p', undefined, '关联插件不存在，该设置项不会生效，可删除。'),
    );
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
          selectedId = null;
          ctx.toast('孤立设置已删除', 'success');
          ctx.refresh();
        } catch (error) {
          ctx.toast(`删除失败：${messageOf(error)}`, 'error');
        }
      })();
    });
    box.appendChild(remove);
    return box;
  }

  function renderForm(entry: PluginSettingsEntryView): void {
    main.replaceChildren();
    main.dataset.settingsId = entry.pluginId;
    main.appendChild(renderHeader(entry));

    if (!entry.exists) {
      main.appendChild(renderOrphan(entry));
      return;
    }
    if (!entry.schema) {
      main.appendChild(
        el(
          'p',
          'sp-settings-notice sp-muted',
          '该插件未声明设置契约，无可编辑的设置项。',
        ),
      );
      return;
    }

    const status = el('span', 'sp-muted');
    status.dataset.role = 'entry-status';
    status.setAttribute('role', 'status');

    const controls: FieldControl[] = [];
    const form = el('div', 'sp-settings-sections');
    for (const section of entry.schema.sections) {
      const fieldset = el('fieldset', 'sp-settings-section');
      fieldset.dataset.sectionId = section.id;
      fieldset.appendChild(el('legend', 'sp-settings-section-title', section.title));
      if (section.description) {
        fieldset.appendChild(el('p', 'sp-settings-section-desc', section.description));
      }
      const fields: SettingsField[] = section.fields;
      for (const field of fields) {
        const control = renderField(field, entry.data);
        controls.push(control);
        fieldset.appendChild(control.node);
      }
      form.appendChild(fieldset);
    }
    main.appendChild(form);

    const actions = el('div', 'sp-row sp-settings-actions');
    const save = el('button', 'sp-btn sp-btn-primary', '保存');
    save.type = 'button';
    save.dataset.action = 'save-settings-data';
    const reset = el('button', 'sp-btn sp-btn-sm', '恢复默认值');
    reset.type = 'button';
    reset.dataset.action = 'reset-settings-defaults';
    reset.addEventListener('click', () => {
      for (const control of controls) control.setDefault();
      status.textContent = '已填入默认值，点击保存后生效';
    });
    save.addEventListener('click', () => {
      const data = cloneSettingsData(entry.data);
      const errors: string[] = [];
      for (const control of controls) {
        const coerced = coerceFieldValue(control.field, control.read());
        if (!coerced.ok) {
          errors.push(coerced.error);
          continue;
        }
        setSettingValue(data, control.field.key, coerced.value);
      }
      if (errors.length > 0) {
        status.textContent = errors.slice(0, 3).join('；');
        ctx.toast('请检查设置项', 'error');
        return;
      }
      setBusy(save, true, '保存中…');
      status.textContent = '';
      void host
        .setPluginSettingsData(entry.pluginId, data)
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
    actions.append(save, reset, status);
    main.appendChild(actions);
  }

  function render(state: HostState): void {
    const entries = state.settings?.entries ?? [];
    nav.replaceChildren();
    main.replaceChildren();
    if (entries.length === 0) {
      const empty = el('div', 'sp-empty', '当前没有插件设置项。');
      empty.dataset.role = 'plugin-settings-empty';
      main.appendChild(empty);
      return;
    }
    const selected = ensureSelection(entries);
    renderNav(entries);
    if (selected) renderForm(selected);
  }

  function refresh(state: HostState): void {
    render(state);
  }

  return { element, refresh, activate: refresh };
}
