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
  createDefaultListItem,
  defaultFieldValue,
  evaluateVisibility,
  getSettingValue,
  isNonDataField,
  isPlainObject,
  mergeSettingsData,
  type SettingsFileEntry,
  readFieldValue,
  readFileFieldValue,
  resolveSelectOptions,
  schemaHasSecretFields,
  setSettingValue,
  settingsFileSrc,
  splitSettingsBySecret,
} from '@shared';
import type {
  HostState,
  OpenSettingsOptions,
  PluginActionResult,
  PluginActionSpec,
  PluginConfig,
  PluginSettingsEntryView,
  SettingsField,
  SettingsFileValue,
  SettingsLayout,
  SettingsListItem,
  SettingsVisibilityRule,
} from '@shared';
import { createPluginActionButton } from '../action-button';
import { createColorPicker } from '../color-picker';
import type { Panel, UiContext } from '../context';
import { el, messageOf, setBusy } from '../dom';

interface FieldControl {
  node: HTMLElement;
  field: SettingsField;
  isData: boolean;
  read(): unknown;
  setDefault(): void;
  setValue?(value: unknown): void;
}

interface FieldRenderContext {
  pluginId: string;
  getData(): PluginConfig;
  registerDynamicSelect(refresh: () => void): void;
  refreshDynamicSelects(): void;
  applyPatch(patch: PluginConfig): void;
  ui: UiContext;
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

export function resolveFieldLayout(
  field: SettingsField,
  inheritedLayout?: SettingsLayout,
): SettingsLayout {
  return field.layout ?? inheritedLayout ?? (field.type === 'list' ? 'vertical' : 'horizontal');
}

function renderField(
  field: SettingsField,
  data: PluginConfig,
  context: FieldRenderContext,
  idPrefix = 'sp-field',
  inheritedLayout?: SettingsLayout,
): FieldControl {
  const layout = resolveFieldLayout(field, inheritedLayout);
  const wrapper = el('div', 'sp-field');
  wrapper.dataset.fieldKey = field.key;
  wrapper.dataset.layout = layout;

  const label = el('label', 'sp-field-label', field.label);
  const controlId = `${idPrefix}-${field.key.replace(/[^A-Za-z0-9_-]/g, '-')}`;
  label.htmlFor = controlId;
  wrapper.appendChild(label);
  if (field.description && field.type !== 'info') {
    const desc = el('p', 'sp-field-desc', field.description);
    wrapper.appendChild(desc);
  }
  const control = el('div', 'sp-field-control');
  wrapper.appendChild(control);

  let read: () => unknown = () => null;
  let setDefault: () => void = () => {};
  let setValue: ((value: unknown) => void) | undefined;
  const isData = !isNonDataField(field);
  const current = isData ? readFieldValue(data, field) : null;

  switch (field.type) {
    case 'info': {
      const text = typeof field.default === 'string' ? field.default : (field.description ?? '');
      const box = el('div', 'sp-field-info', text);
      control.appendChild(box);
      break;
    }
    case 'action': {
      const row = el('div', 'sp-field-action-row');
      const actionStatus = el('span', 'sp-muted sp-field-action-status');
      actionStatus.setAttribute('role', 'status');
      const spec: PluginActionSpec = {
        id: field.actionId ?? field.key,
        label: field.buttonLabel ?? field.label,
        ...(field.description ? { description: field.description } : {}),
        ...(field.tone ? { tone: field.tone } : {}),
        ...(field.icon ? { icon: field.icon } : {}),
        ...(field.confirm !== undefined ? { confirm: field.confirm } : {}),
        ...(field.busyLabel ? { busyLabel: field.busyLabel } : {}),
        ...(field.backendRoute ? { backendRoute: field.backendRoute } : {}),
        ...(field.method ? { method: field.method } : {}),
        ...(field.openUrl ? { openUrl: field.openUrl } : {}),
        ...(field.openSettings !== undefined ? { openSettings: field.openSettings } : {}),
        ...(field.closeSettingsAfter ? { closeSettingsAfter: true } : {}),
      };
      const button = createPluginActionButton({
        pluginId: context.pluginId,
        spec,
        placement: 'settings-field',
        small: true,
        host: context.ui.host,
        confirm: context.ui.confirm,
        toast: context.ui.toast,
        getDraft: context.getData,
        fieldKey: field.key,
        onStart: () => {
          actionStatus.textContent = '';
        },
        onResult: (result) => {
          if (result.patch) context.applyPatch(result.patch);
          if (result.message) actionStatus.textContent = result.message;
          else if (result.ok === false) actionStatus.textContent = '执行失败';
        },
        onError: (msg) => {
          actionStatus.textContent = `失败：${msg}`;
        },
      });
      row.append(button, actionStatus);
      control.appendChild(row);
      break;
    }
    case 'list': {
      const box = el('div', 'sp-list-box');
      const itemsNode = el('div', 'sp-list-items');
      const add = el('button', 'sp-btn sp-btn-sm', `添加${field.itemLabel ?? '项目'}`);
      add.type = 'button';
      add.dataset.action = 'add-list-item';
      const rows: Array<{
        item: SettingsListItem;
        controls: FieldControl[];
        title: HTMLElement;
      }> = [];
      const updateTitles = (): void => {
        rows.forEach((row, index) => {
          row.title.textContent = `${field.itemLabel ?? '项目'} ${index + 1}`;
        });
      };
      const appendItem = (item: SettingsListItem): void => {
        const card = el('article', 'sp-list-item');
        const head = el('div', 'sp-list-item-head');
        const title = el('strong', 'sp-list-item-title');
        const row = { item, controls: [] as FieldControl[], title };
        const remove = el('button', 'sp-btn sp-btn-sm sp-btn-danger', '移除');
        remove.type = 'button';
        remove.dataset.action = 'remove-list-item';
        remove.addEventListener('click', () => {
          rows.splice(rows.indexOf(row), 1);
          card.remove();
          updateTitles();
          context.refreshDynamicSelects();
        });
        head.append(title, remove);
        card.appendChild(head);
        const body = el('div', 'sp-list-item-fields');
        for (const child of field.fields ?? []) {
          const childControl = renderField(
            child,
            item,
            context,
            `${controlId}-${String(item.id)}`,
            layout,
          );
          row.controls.push(childControl);
          body.appendChild(childControl.node);
        }
        rows.push(row);
        card.appendChild(body);
        itemsNode.appendChild(card);
        updateTitles();
      };

      add.addEventListener('click', () => {
        appendItem(createDefaultListItem(field));
        context.refreshDynamicSelects();
      });
      if (Array.isArray(current)) {
        for (const item of current) appendItem({ ...item });
      }
      box.append(itemsNode, add);
      control.appendChild(box);
      read = () => rows.map(({ item, controls }) => {
        const next: SettingsListItem = { ...item };
        for (const childControl of controls) {
          if (!childControl.isData) continue;
          setSettingValue(next, childControl.field.key, childControl.read());
        }
        return next;
      });
      setDefault = () => {
        rows.length = 0;
        itemsNode.replaceChildren();
        context.refreshDynamicSelects();
      };
      setValue = (value) => {
        rows.length = 0;
        itemsNode.replaceChildren();
        if (Array.isArray(value)) {
          for (const item of value) {
            if (isPlainObject(item)) appendItem({ ...(item as SettingsListItem) });
          }
        }
        context.refreshDynamicSelects();
      };
      break;
    }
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
      setValue = (value) => {
        input.checked = Boolean(value);
        text.textContent = input.checked ? '开启' : '关闭';
      };
      break;
    }
    case 'select': {
      const select = el('select', 'sp-select');
      select.id = controlId;
      let initialized = false;
      const refresh = (): void => {
        const currentValue = initialized ? select.value : String(current ?? '');
        initialized = true;
        select.replaceChildren();
        for (const option of resolveSelectOptions(field, context.getData())) {
          const node = el('option', undefined, option.label);
          node.value = option.value;
          select.appendChild(node);
        }
        select.value = currentValue;
        if (select.value !== currentValue) select.value = select.options[0]?.value ?? '';
      };
      refresh();
      if (field.optionsSource) context.registerDynamicSelect(refresh);
      control.appendChild(select);
      read = () => select.value;
      setDefault = () => {
        select.value = String(defaultFieldValue(field));
        if (select.value !== String(defaultFieldValue(field))) select.value = select.options[0]?.value ?? '';
      };
      setValue = (value) => {
        const next = String(value ?? '');
        select.value = next;
        if (select.value !== next) select.value = select.options[0]?.value ?? '';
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
        setValue = (value) => {
          input.value = String(value ?? defaultFieldValue(field));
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
      setValue = (value) => {
        input.value = value === undefined || value === null ? '' : String(value);
      };
      break;
    }
    case 'textarea': {
      const textarea = el('textarea', 'sp-textarea');
      textarea.id = controlId;
      textarea.rows = field.rows ?? 4;
      if (field.placeholder) textarea.placeholder = field.placeholder;
      if (field.maxLength !== undefined) textarea.maxLength = field.maxLength;
      if (field.secret) {
        textarea.spellcheck = false;
        textarea.autocomplete = 'off';
      }
      textarea.value = String(current);
      control.appendChild(textarea);
      read = () => textarea.value;
      setDefault = () => {
        textarea.value = String(defaultFieldValue(field));
      };
      setValue = (value) => {
        textarea.value = String(value ?? '');
      };
      break;
    }
    case 'color': {
      const picker = createColorPicker(controlId, field.label, String(current));
      control.appendChild(picker.node);
      read = picker.read;
      setDefault = () => picker.setValue(String(defaultFieldValue(field)));
      setValue = (value) => picker.setValue(String(value ?? ''));
      break;
    }
    case 'file': {
      const multiple = Boolean(field.multiple);
      const initial = readFileFieldValue(data, field);
      let selected: SettingsFileEntry[] = multiple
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

      let revision = 0;
      const invalidateRead = (): void => {
        revision++;
        wrapper.removeAttribute('aria-busy');
        status.textContent = '';
      };
      const updateView = (): void => {
        list.replaceChildren();
        for (const [index, file] of selected.entries()) {
          const src = settingsFileSrc(file);
          if (('assetUrl' in file || /^data:image\/[\w.+-]+;base64,/i.test(src)) &&
              (field.accept === 'image/*' || file.type.startsWith('image/'))) {
            const preview = el('img', 'sp-file-preview');
            preview.alt = file.name;
            preview.src = src;
            list.appendChild(preview);
          }
          const item = el('div', 'sp-file-item');
          item.appendChild(el('span', 'sp-file-name', file.name));
          item.appendChild(
            el('span', 'sp-file-meta', `${file.type || '未知类型'} · ${formatFileSize(file.size)}`),
          );
          const remove = el('button', 'sp-btn sp-btn-sm', '移除');
          remove.type = 'button';
          remove.dataset.action = 'remove-file';
          remove.addEventListener('click', () => {
            invalidateRead();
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
        invalidateRead();
        selected = [];
        input.value = '';
        updateView();
      });
      input.addEventListener('change', () => {
        void (async () => {
          const files = Array.from(input.files ?? []);
          if (files.length === 0) return;
          const currentRead = ++revision;
          wrapper.setAttribute('aria-busy', 'true');
          status.textContent = '读取中…';
          try {
            if (field.accept === 'image/*' && files.some(file => !file.type.startsWith('image/'))) {
              throw new Error('请选择图片文件');
            }
            const values: SettingsFileValue[] = [];
            for (const file of files) values.push(await readFileAsSettingValue(file));
            if (currentRead !== revision) return;
            const last = values[values.length - 1];
            selected = multiple ? [...selected, ...values] : last ? [last] : [];
            status.textContent = '';
          } catch (error) {
            if (currentRead !== revision) return;
            status.textContent = `读取失败：${messageOf(error)}`;
          }
          wrapper.removeAttribute('aria-busy');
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
        invalidateRead();
        selected = [];
        input.value = '';
        updateView();
      };
      setValue = (value) => {
        invalidateRead();
        selected = multiple
          ? Array.isArray(value)
            ? (value as SettingsFileEntry[])
            : []
          : value && !Array.isArray(value)
            ? [value as SettingsFileEntry]
            : [];
        input.value = '';
        updateView();
      };
      break;
    }
    case 'password':
    default: {
      const input = el('input', 'sp-input');
      const isPassword = field.type === 'password' || Boolean(field.secret);
      input.type = isPassword ? 'password' : 'text';
      if (isPassword) input.autocomplete = 'off';
      input.id = controlId;
      if (field.placeholder) input.placeholder = field.placeholder;
      if (field.maxLength !== undefined) input.maxLength = field.maxLength;
      input.value = String(current);
      control.appendChild(input);
      read = () => input.value;
      setDefault = () => {
        input.value = String(defaultFieldValue(field));
      };
      setValue = (value) => {
        input.value = String(value ?? '');
      };
      break;
    }
  }

  return { node: wrapper, field, isData, read, setDefault, ...(setValue ? { setValue } : {}) };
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
  let renderedPluginId: string | null = null;
  let renderRevision = 0;

  function resetPanelScroll(): void {
    if (ctx.resetScroll) {
      ctx.resetScroll();
      return;
    }
    const scroller = element.closest<HTMLElement>('.sp-content');
    if (scroller) {
      scroller.scrollTop = 0;
      scroller.scrollLeft = 0;
    }
  }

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

      button.addEventListener('click', () => {
        selectedId = entry.pluginId;
        const state = host.getState();
        render(state);
      });
      nav.appendChild(button);
    }
  }

  function collectEntryActions(entry: PluginSettingsEntryView): PluginActionSpec[] {
    const byId = new Map<string, PluginActionSpec>();
    for (const action of entry.schema?.actions ?? []) {
      byId.set(action.id, {
        ...action,
        placements: action.placements?.length ? action.placements : ['settings-footer'],
      });
    }
    for (const action of entry.actions ?? []) {
      byId.set(action.id, action);
    }
    return [...byId.values()];
  }

  function renderHeader(
    entry: PluginSettingsEntryView,
    headerActions: readonly PluginActionSpec[],
    actionBridge: {
      getDraft: () => PluginConfig;
      applyPatch: (patch: PluginConfig) => void;
      setStatus: (message: string) => void;
    },
  ): HTMLElement {
    const header = el('div', 'sp-settings-card-head');
    const title = el('div', 'sp-settings-title');
    title.append(el('strong', undefined, entry.name), el('code', 'sp-chip', entry.pluginId));
    if (!entry.exists) title.appendChild(badge('孤立', 'warn'));
    else if (!entry.pluginEnabled) title.appendChild(badge('插件已禁用', 'muted'));
    header.appendChild(title);

    if (entry.exists) {
      const right = el('div', 'sp-settings-head-actions');
      for (const spec of headerActions) {
        right.appendChild(
          createPluginActionButton({
            pluginId: entry.pluginId,
            spec: entry.pluginEnabled ? spec : { ...spec, disabled: true },
            placement: 'settings-header',
            small: true,
            host,
            confirm: ctx.confirm,
            toast: ctx.toast,
            getDraft: actionBridge.getDraft,
            onResult: (result) => {
              if (result.patch) actionBridge.applyPatch(result.patch);
              if (result.message) actionStatusText(actionBridge, result);
            },
            onError: (msg) => actionBridge.setStatus(`操作失败：${msg}`),
          }),
        );
      }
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
      right.appendChild(switchLabel);
      header.appendChild(right);
    }
    return header;
  }

  function actionStatusText(
    bridge: { setStatus: (message: string) => void },
    result: PluginActionResult,
  ): void {
    if (result.message) bridge.setStatus(result.message);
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
    const currentRevision = ++renderRevision;
    main.replaceChildren();
    main.dataset.settingsId = entry.pluginId;

    const allActions = collectEntryActions(entry);
    const headerActions = allActions.filter((action) => action.placements?.includes('settings-header'));
    const footerActions = allActions.filter(
      (action) => !action.placements || action.placements.includes('settings-footer'),
    );

    const actionBridge = {
      getDraft: () => cloneSettingsData(entry.data),
      applyPatch: (_patch: PluginConfig) => {},
      setStatus: (_message: string) => {},
    };

    main.appendChild(renderHeader(entry, headerActions, actionBridge));

    if (!entry.exists) {
      main.appendChild(renderOrphan(entry));
      return;
    }
    const schema = entry.schema;
    if (!schema) {
      if (footerActions.length > 0) {
        const status = el('span', 'sp-muted');
        status.dataset.role = 'entry-status';
        status.setAttribute('role', 'status');
        actionBridge.setStatus = (message) => {
          status.textContent = message;
        };
        const actions = el('div', 'sp-row sp-settings-actions');
        for (const spec of footerActions) {
          actions.appendChild(
            createPluginActionButton({
              pluginId: entry.pluginId,
              spec: entry.pluginEnabled ? spec : { ...spec, disabled: true },
              placement: 'settings-footer',
              host,
              confirm: ctx.confirm,
              toast: ctx.toast,
              getDraft: actionBridge.getDraft,
              onResult: (result) => {
                if (result.message) status.textContent = result.message;
              },
              onError: (msg) => {
                status.textContent = `操作失败：${msg}`;
              },
            }),
          );
        }
        actions.appendChild(status);
        main.appendChild(actions);
      } else {
        const notice = el('div', 'sp-settings-notice');
        notice.append(el('p', undefined, '该插件未声明图形化设置表单，仅提供启用开关或自有设置入口。'));
        main.appendChild(notice);
      }
      return;
    }
    const hasSecrets = schemaHasSecretFields(schema);

    const mountSchemaForm = (initialData: PluginConfig): void => {
      const status = el('span', 'sp-muted');
      status.dataset.role = 'entry-status';
      status.setAttribute('role', 'status');
      actionBridge.setStatus = (message) => {
        status.textContent = message;
      };

      const controls: FieldControl[] = [];
      const dynamicSelects: Array<() => void> = [];
      const sectionVisibility: Array<{
        fieldset: HTMLFieldSetElement;
        rule?: SettingsVisibilityRule | SettingsVisibilityRule[];
      }> = [];
      const fieldVisibility: Array<{
        control: FieldControl;
        rule?: SettingsVisibilityRule | SettingsVisibilityRule[];
      }> = [];

      const readDraft = (): PluginConfig => {
        const draft = cloneSettingsData(initialData);
        for (const control of controls) {
          if (!control.isData) continue;
          setSettingValue(draft, control.field.key, control.read());
        }
        return draft;
      };

      const syncVisibility = (): void => {
        const draft = readDraft();
        for (const item of sectionVisibility) {
          item.fieldset.hidden = !evaluateVisibility(item.rule, draft);
        }
        for (const item of fieldVisibility) {
          item.control.node.hidden = !evaluateVisibility(item.rule, draft);
        }
      };

      const applyPatch = (patch: PluginConfig): void => {
        const merged = cloneSettingsData(readDraft());
        const applyFlatOrNested = (target: PluginConfig, prefix: string, value: unknown): void => {
          if (isPlainObject(value) && !controls.some((c) => c.field.key === prefix)) {
            for (const [k, v] of Object.entries(value)) {
              applyFlatOrNested(target, prefix ? `${prefix}.${k}` : k, v);
            }
            return;
          }
          setSettingValue(target, prefix, value);
        };
        for (const [key, value] of Object.entries(patch)) {
          applyFlatOrNested(merged, key, value);
        }
        for (const control of controls) {
          if (!control.isData || !control.setValue) continue;
          const nextValue = getSettingValue(merged, control.field.key);
          if (nextValue !== undefined) {
            setSettingValue(initialData, control.field.key, nextValue);
            control.setValue(nextValue);
          }
        }
        for (const refresh of dynamicSelects) refresh();
        syncVisibility();
      };

      actionBridge.getDraft = readDraft;
      actionBridge.applyPatch = applyPatch;

      const context: FieldRenderContext = {
        pluginId: entry.pluginId,
        getData: readDraft,
        registerDynamicSelect: (refresh) => dynamicSelects.push(refresh),
        refreshDynamicSelects: () => {
          for (const refresh of dynamicSelects) refresh();
        },
        applyPatch,
        ui: ctx,
      };
      const form = el('div', 'sp-settings-sections');
      form.addEventListener('input', () => {
        context.refreshDynamicSelects();
        syncVisibility();
      });
      form.addEventListener('change', () => {
        context.refreshDynamicSelects();
        syncVisibility();
      });

      for (const section of schema.sections) {
        const fieldset = el('fieldset', 'sp-settings-section');
        fieldset.dataset.sectionId = section.id;
        fieldset.appendChild(el('legend', 'sp-settings-section-title', section.title));
        if (section.description) {
          fieldset.appendChild(el('p', 'sp-settings-section-desc', section.description));
        }
        const sectionLayout = section.layout ?? schema.layout;
        const fields: SettingsField[] = section.fields;
        for (const field of fields) {
          const control = renderField(field, initialData, context, 'sp-field', sectionLayout);
          controls.push(control);
          if (field.visibleWhen) {
            fieldVisibility.push({ control, rule: field.visibleWhen });
          }
          fieldset.appendChild(control.node);
        }
        if (section.actions && section.actions.length > 0) {
          const sectionActions = el('div', 'sp-row sp-section-actions');
          for (const spec of section.actions) {
            sectionActions.appendChild(
              createPluginActionButton({
                pluginId: entry.pluginId,
                spec: entry.pluginEnabled ? spec : { ...spec, disabled: true },
                placement: 'settings-footer',
                small: true,
                host,
                confirm: ctx.confirm,
                toast: ctx.toast,
                getDraft: readDraft,
                onResult: (result) => {
                  if (result.patch) applyPatch(result.patch);
                  if (result.message) status.textContent = result.message;
                },
                onError: (msg) => {
                  status.textContent = `操作失败：${msg}`;
                },
              }),
            );
          }
          fieldset.appendChild(sectionActions);
        }
        if (section.visibleWhen) {
          sectionVisibility.push({ fieldset, rule: section.visibleWhen });
        }
        form.appendChild(fieldset);
      }
      main.appendChild(form);
      syncVisibility();

      const actions = el('div', 'sp-row sp-settings-actions');
      const hasDataControls = controls.some((control) => control.isData);
      if (hasDataControls) {
        const save = el('button', 'sp-btn sp-btn-primary', '保存');
        save.type = 'button';
        save.dataset.action = 'save-settings-data';
        const reset = el('button', 'sp-btn sp-btn-sm', '恢复默认值');
        reset.type = 'button';
        reset.dataset.action = 'reset-settings-defaults';
        reset.addEventListener('click', () => {
          for (const control of controls) control.setDefault();
          context.refreshDynamicSelects();
          syncVisibility();
          status.textContent = '已填入默认值，点击保存后生效';
        });
        save.addEventListener('click', () => {
          if (form.querySelector('[aria-busy="true"]')) {
            status.textContent = '文件读取中，请稍后保存';
            return;
          }
          const rawData = cloneSettingsData(initialData);
          for (const control of controls) {
            if (!control.isData) continue;
            setSettingValue(rawData, control.field.key, control.read());
          }
          const data = cloneSettingsData(initialData);
          const errors: string[] = [];
          for (const control of controls) {
            if (!control.isData) continue;
            const field = control.field;
            const raw = getSettingValue(rawData, field.key);
            const coerced = coerceFieldValue(field, raw, rawData);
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
          const commit = hasSecrets
            ? (() => {
                const { publicData, secretData } = splitSettingsBySecret(schema, data);
                return host.setPluginSettingsData(entry.pluginId, publicData, secretData);
              })()
            : host.setPluginSettingsData(entry.pluginId, data);
          void commit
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
        actions.append(save, reset);
      }

      for (const spec of footerActions) {
        actions.appendChild(
          createPluginActionButton({
            pluginId: entry.pluginId,
            spec: entry.pluginEnabled ? spec : { ...spec, disabled: true },
            placement: 'settings-footer',
            host,
            confirm: ctx.confirm,
            toast: ctx.toast,
            getDraft: readDraft,
            onResult: (result) => {
              if (result.patch) applyPatch(result.patch);
              if (result.message) status.textContent = result.message;
            },
            onError: (msg) => {
              status.textContent = `操作失败：${msg}`;
            },
          }),
        );
      }

      actions.appendChild(status);
      main.appendChild(actions);
    };

    if (!hasSecrets) {
      mountSchemaForm(entry.data);
      return;
    }

    const loading = el('p', 'sp-muted', '正在加载设置…');
    main.appendChild(loading);
    void host
      .getPluginSecrets(entry.pluginId)
      .then((secrets) => {
        if (currentRevision !== renderRevision || main.dataset.settingsId !== entry.pluginId) return;
        loading.remove();
        mountSchemaForm(mergeSettingsData(entry.data, secrets));
      })
      .catch((error: unknown) => {
        if (currentRevision !== renderRevision || main.dataset.settingsId !== entry.pluginId) return;
        loading.textContent = `读取敏感设置失败：${messageOf(error)}`;
      });
  }

  function render(state: HostState): void {
    const entries = (state.settings?.entries ?? []).filter(
      (entry) =>
        entry.schema ||
        (entry.actions?.length ?? 0) > 0 ||
        entry.hasSettingsPermission ||
        Object.keys(entry.data).length > 0 ||
        !entry.exists,
    );
    nav.replaceChildren();
    main.replaceChildren();
    if (entries.length === 0) {
      selectedId = null;
      const changed = renderedPluginId !== null;
      renderedPluginId = null;
      const empty = el('div', 'sp-empty', '当前没有插件设置项。');
      empty.dataset.role = 'plugin-settings-empty';
      main.appendChild(empty);
      if (changed) resetPanelScroll();
      return;
    }
    const selected = ensureSelection(entries);
    const nextPluginId = selected?.pluginId ?? null;
    const changed = nextPluginId !== renderedPluginId;
    renderedPluginId = nextPluginId;
    renderNav(entries);
    if (selected) renderForm(selected);
    if (changed) resetPanelScroll();
  }

  function refresh(state: HostState): void {
    render(state);
  }

  function activate(state: HostState, options?: OpenSettingsOptions): void {
    if (options?.pluginId) selectedId = options.pluginId;
    render(state);
  }

  return { element, refresh, activate };
}
