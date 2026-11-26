import { isSafeHref, LIMITS } from '@shared';
import { createColorPicker } from '../../_shared/color-picker';
import { COLOR_PICKER_STYLES } from '../../_shared/color-picker-style';
import { el, makeButton } from '../../_shared/dom';
import { siteIconField } from './site-icon-field';

export interface SiteDialogValues {
  icon: string;
  name: string;
  defaultUrl: string;
  lanUrl: string;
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

const STYLES = `
.site-dialog {
  position: fixed; inset: 0; margin: auto; box-sizing: border-box; pointer-events: auto;
  width: min(420px, calc(100% - 28px)); max-width: 100%; padding: 0;
  max-height: calc(100vh - 28px); max-height: calc(100dvh - 28px); overflow: auto;
  overscroll-behavior: contain; border: 1px solid var(--sp-border, #c1c5ca);
  border-radius: var(--sp-radius, 12px); color: var(--sp-fg, #21252b);
  background: var(--sp-bg-elevated, white); box-shadow: 0 18px 64px #0004;
  font: 14px/1.45 var(--sp-font, system-ui, sans-serif); text-align: start;
}
.site-dialog::backdrop { background: rgb(0 0 0 / 45%); }
.site-dialog form { display: grid; gap: 12px; padding: 20px; margin: 0; }
.site-dialog h2 { font-family: inherit; font-size: 18px; font-weight: 600; line-height: 1.4; margin: 0 0 2px; }
.site-dialog-field { display: grid; gap: 5px; font-weight: 500; }
.site-dialog-input, .site-dialog-button {
  box-sizing: border-box; min-width: 0; min-height: 38px; padding: 6px 10px;
  color: inherit; background: var(--sp-bg-elevated, white); border: 1px solid var(--sp-border, #bec2c6);
  border-radius: 7px; font: inherit;
}
.site-dialog-input { width: 100%; font-weight: 400; }
.site-dialog :is(.site-dialog-input,.site-dialog-button):focus-visible { outline: 2px solid var(--sp-accent, #347ac8); outline-offset: 2px; }
.site-dialog-input[aria-invalid=true] { border-color: #ba3232; }
.site-dialog-button { cursor: pointer; }
.site-dialog-button:disabled { opacity: .55; cursor: default; }
.site-dialog-colors, .site-dialog-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.site-icon-row { display:grid; grid-template-columns:42px minmax(0,1fr); align-items:center; gap:8px; }
.site-icon-preview { width:42px; height:42px; border:1px solid var(--sp-border,#bec2c6); border-radius:7px; overflow:hidden; }
.site-icon-sample { width:100%; height:100%; display:grid; place-items:center; }
.site-icon-sample img { width:100%; height:100%; display:block; object-fit:contain; }
.site-icon-actions { display:flex; flex-wrap:wrap; gap:8px; }
.site-icon-status { font-size:12px; font-weight:400; color:var(--sp-fg-muted,#646a73); }
.site-dialog [hidden] { display:none !important; }
.site-dialog-colors label { margin-inline-end: auto; }
.site-dialog-actions { justify-content: flex-end; margin-top: 3px; }
.site-dialog-delete { margin-inline-end: auto; color: var(--sp-danger, #b63838); }
.site-dialog-save { color: var(--sp-accent-fg, white); background: var(--sp-accent, #286bb2); border-color: transparent; }
.site-dialog-error { margin: 0; color: var(--sp-danger, #b63838); overflow-wrap: anywhere; }
@media (max-width: 560px) {
  .site-dialog form { padding: 16px; gap: 10px; }
  .site-dialog-input { font-size: 16px; }
  .site-dialog-button, .site-dialog-input { min-height: 44px; }
  .site-dialog .sp-cp-chip { width: 44px; height: 44px; }
}
`;

let serial = 0;

export function openSiteDialog(host: HTMLElement, options: SiteDialogOptions): { close(): void } {
  const root = host.getRootNode();
  const invoker = root instanceof ShadowRoot ? root.activeElement : host.ownerDocument.activeElement;
  const prefix = `nav-site-${++serial}`;
  const initial = options.initial;
  const style = el('style');
  style.textContent = STYLES + COLOR_PICKER_STYLES;
  const dialog = el('dialog', 'site-dialog');
  const form = el('form');
  form.noValidate = true;
  const title = el('h2', '', initial ? '编辑站点' : '添加站点');
  title.id = `${prefix}-title`;
  dialog.setAttribute('aria-labelledby', title.id);
  form.append(title);

  function field(key: 'name' | 'defaultUrl' | 'lanUrl', label: string, type: 'url' | 'text', placeholder: string) {
    const row = el('label', 'site-dialog-field', label);
    const input = el('input', 'site-dialog-input');
    input.type = type;
    input.name = key;
    input.value = initial?.[key] ?? '';
    input.placeholder = placeholder;
    if (type === 'url') input.spellcheck = false;
    row.append(input);
    form.append(row);
    return input;
  }
  const save = makeButton('保存', 'site-dialog-button site-dialog-save');
  const name = field('name', '名称', 'text', '站点名称');
  name.required = true;
  name.autofocus = true;
  const icon = siteIconField(`${prefix}-icon`, initial?.icon ?? '', name, blocked => { save.disabled = blocked; });
  title.after(icon.node);
  const defaultUrl = field('defaultUrl', '默认地址', 'url', 'https://example.com');
  const lanUrl = field('lanUrl', '内网地址', 'url', 'http://192.168.1.1');
  const colors = el('div', 'site-dialog-colors');
  const colorLabel = el('label', '', '卡片背景色');
  colorLabel.htmlFor = `${prefix}-color`;
  const picker = createColorPicker(colorLabel.htmlFor, '卡片背景色', initial?.color.toLowerCase() ?? '');
  const clear = makeButton('跟随主题', 'site-dialog-button');
  const syncColor = () => { clear.disabled = !picker.read(); };
  clear.addEventListener('click', () => {
    picker.setValue('');
    syncColor();
    picker.node.querySelector('button')?.focus();
  });
  picker.node.addEventListener('input', syncColor);
  syncColor();
  colors.append(colorLabel, picker.node, clear);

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
    const button = makeButton('删除', 'site-dialog-button site-dialog-delete');
    button.addEventListener('click', () => {
      if (!busy && window.confirm(`删除站点「${initial.name}」？`)) void commit(remove);
    });
    actions.append(button);
  }
  actions.append(cancel, save);
  form.append(colors, error, actions);
  dialog.append(style, form);
  host.append(dialog);
  form.addEventListener('input', clearError);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy || icon.blocked()) return;
    clearError();
    const values = { icon: icon.read(), name: name.value.trim(), defaultUrl: defaultUrl.value.trim(), lanUrl: lanUrl.value.trim(), color: picker.read() };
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
