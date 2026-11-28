import { isNavOpenMode, isSafeHref, LIMITS, type NavOpenMode } from '@shared';
import { createColorPicker } from '../../_shared/color-picker';
import { COLOR_PICKER_STYLES } from '../../_shared/color-picker-style';
import { el, makeButton, svgIcon } from '../../_shared/dom';
import { siteIconField } from './site-icon-field';

export interface SiteDialogValues {
  icon: string;
  name: string;
  defaultUrl: string;
  lanUrl: string;
  openMode: NavOpenMode | 'inherit';
  /** 空串跟随主题；其余值为 #rrggbb 或 #rrggbbaa。 */
  color: string;
}

type WriteResult = void | string | Promise<void | string>;
export interface SiteDialogOptions {
  initial?: SiteDialogValues;
  /** 返回错误文案或抛错时保留草稿。 */
  onSave(values: SiteDialogValues): WriteResult;
  onDelete?(): WriteResult;
  onClose?(): void;
}

import { NAV_DIALOG_STYLES } from './nav-dialog-style';

let serial = 0;

export function openSiteDialog(host: HTMLElement, options: SiteDialogOptions): { close(): void } {
  const root = host.getRootNode();
  const invoker = root instanceof ShadowRoot ? root.activeElement : host.ownerDocument.activeElement;
  const prefix = `nav-site-${++serial}`;
  const initial = options.initial;
  const style = el('style');
  style.textContent = NAV_DIALOG_STYLES + COLOR_PICKER_STYLES;
  const dialog = el('dialog', 'site-dialog');
  const form = el('form', 'site-form');
  const header = el('header', 'site-dialog-header');
  const body = el('div', 'site-dialog-body');
  const addresses = el('div', 'site-dialog-addresses');
  const close = makeButton('', 'site-tool site-close', '关闭');
  close.setAttribute('aria-label', '关闭');
  close.append(svgIcon('close'));
  form.noValidate = true;
  const title = el('h2', '', initial ? '编辑站点' : '添加站点');
  title.id = `${prefix}-title`;
  dialog.setAttribute('aria-labelledby', title.id);
  header.append(title, close);
  form.append(header, body);

  function field(key: 'name' | 'defaultUrl' | 'lanUrl', label: string, type: 'url' | 'text', placeholder: string) {
    const row = el('label', 'site-dialog-field', label);
    const input = el('input', 'site-dialog-input');
    input.type = type;
    input.name = key;
    input.value = initial?.[key] ?? '';
    input.placeholder = placeholder;
    if (type === 'url') input.spellcheck = false;
    row.append(input);
    (type === 'url' ? addresses : body).append(row);
    return input;
  }
  const save = makeButton('保存', 'site-dialog-button site-dialog-save');
  const name = field('name', '名称', 'text', '站点名称');
  name.required = true;
  name.autofocus = true;
  const icon = siteIconField(`${prefix}-icon`, initial?.icon ?? '', name, blocked => { save.disabled = blocked; });
  body.append(icon.node, addresses);
  const defaultUrl = field('defaultUrl', '默认地址', 'url', 'https://example.com');
  const lanUrl = field('lanUrl', '内网地址', 'url', 'http://192.168.1.1');
  const modeLabel = el('label', 'site-dialog-field', '打开方式');
  const mode = el('select', 'site-dialog-input');
  mode.name = 'openMode';
  for (const [value, label] of [['inherit', '跟随插件设置'], ['current', '当前页面'], ['new-tab', '新标签页']]) {
    mode.add(new Option(label, value));
  }
  mode.value = initial?.openMode ?? 'inherit';
  modeLabel.append(mode);
  body.append(modeLabel);
  const colors = el('div', 'site-dialog-colors');
  const colorLabel = el('label', '', '卡片背景色');
  colorLabel.htmlFor = `${prefix}-color`;
  const picker = createColorPicker(colorLabel.htmlFor, '卡片背景色', initial?.color.toLowerCase() ?? '');
  const colorValue = el('span', 'site-color-value');
  const clear = makeButton('恢复默认', 'site-tool');
  const syncColor = () => {
    const value = picker.read();
    colorValue.textContent = value ? value.toUpperCase() : '默认';
    clear.hidden = !value;
    colors.classList.toggle('is-default', !value);
  };
  clear.addEventListener('click', () => {
    picker.setValue('');
    syncColor();
    picker.node.querySelector('button')?.focus();
  });
  picker.node.addEventListener('input', syncColor);
  syncColor();
  colors.append(colorLabel, picker.node, colorValue, clear);

  const error = el('p', 'site-dialog-error');
  error.id = `${prefix}-error`;
  error.setAttribute('role', 'alert');
  error.hidden = true;
  const actions = el('div', 'site-dialog-actions');
  const cancel = makeButton('取消', 'site-dialog-button');
  save.type = 'submit';
  let busy = false;
  let closed = false;

  function finish(): void {
    if (closed) return;
    closed = true;
    icon.dispose();
    if (dialog.open) dialog.close();
    dialog.remove();
    if (invoker instanceof HTMLElement && invoker.isConnected) invoker.focus({ preventScroll: true });
    options.onClose?.();
  }
  function showError(message: string, input?: HTMLInputElement): void {
    error.textContent = message;
    error.hidden = false;
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', error.id);
      input.focus();
    }
  }
  const clearError = () => {
    error.hidden = true;
    for (const input of [name, defaultUrl, lanUrl]) {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  };
  async function commit(write: () => WriteResult): Promise<void> {
    if (busy || closed) return;
    clearError();
    busy = true;
    form.inert = true;
    dialog.setAttribute('aria-busy', 'true');
    try {
      const result = await write();
      if (closed) return;
      if (typeof result === 'string') showError(result || '写入失败，请重试。');
      else finish();
    } catch (reason) {
      if (!closed) showError((reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : '') || '写入失败，请重试。');
    } finally {
      busy = false;
      if (!closed) {
        form.inert = false;
        dialog.removeAttribute('aria-busy');
        save.focus({ preventScroll: true });
      }
    }
  }
  const remove = options.onDelete;
  if (initial && remove) {
    const button = makeButton('删除站点', 'site-dialog-button site-dialog-delete');
    button.addEventListener('click', () => {
      if (!busy && window.confirm(`删除站点「${initial.name}」？`)) void commit(remove);
    });
    actions.append(button);
  }
  actions.append(cancel, save);
  body.append(colors, error);
  form.append(actions);
  close.addEventListener('click', () => { if (!busy) finish(); });
  dialog.append(style, form);
  host.append(dialog);
  form.addEventListener('input', clearError);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy || icon.blocked()) return;
    clearError();
    const values: SiteDialogValues = { icon: icon.read(), name: name.value.trim(), defaultUrl: defaultUrl.value.trim(), lanUrl: lanUrl.value.trim(), color: picker.read(), openMode: isNavOpenMode(mode.value) ? mode.value : 'inherit' };
    if (!values.name) return showError('站点名称不能为空。', name);
    if (values.name.length > LIMITS.nameLength) return showError(`站点名称最多 ${LIMITS.nameLength} 个字符。`, name);
    for (const [input, label] of [[defaultUrl, '默认地址'], [lanUrl, '内网地址']] as const) {
      const url = input.value.trim();
      if (url && !isSafeHref(url)) return showError(`${label}必须是有效的 HTTP 或 HTTPS 网址，且不超过 ${LIMITS.urlLength} 个字符。`, input);
    }
    void commit(() => options.onSave(values));
  });
  cancel.addEventListener('click', finish);
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); if (!busy) finish(); });
  dialog.addEventListener('close', finish);
  dialog.addEventListener('keydown', (event) => { if (event.key === 'Escape') event.stopPropagation(); });
  dialog.showModal();
  name.focus({ preventScroll: true });
  return { close: finish };
}
