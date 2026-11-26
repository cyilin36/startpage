import { LIMITS } from '@shared';
import { el, makeButton } from '../../_shared/dom';
import { NAV_DIALOG_STYLES } from './nav-dialog-style';

interface Options {
  name?: string;
  save(name: string): Promise<string | undefined>;
  remove?(): Promise<string | undefined>;
  onClose(): void;
}

export function openGroupDialog(host: HTMLElement, options: Options): { close(): void } {
  const dialog = el('dialog', 'site-dialog group-dialog');
  const style = el('style');
  style.textContent = NAV_DIALOG_STYLES;
  const form = el('form');
  const title = options.name === undefined ? '新增分组' : '编辑分组';
  dialog.setAttribute('aria-label', title);
  const label = el('label', 'site-dialog-field', '分组名称');
  const name = el('input', 'site-dialog-input');
  name.name = 'groupName';
  name.value = options.name ?? '';
  name.maxLength = LIMITS.nameLength;
  name.required = true;
  label.append(name);
  const error = el('p', 'site-dialog-error');
  error.setAttribute('role', 'alert');
  error.hidden = true;
  const actions = el('div', 'site-dialog-actions');
  const cancel = makeButton('取消', 'site-dialog-button');
  const save = makeButton('保存', 'site-dialog-button site-dialog-save');
  save.type = 'submit';
  let busy = false;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    dialog.close();
    dialog.remove();
    options.onClose();
  }
  async function write(action: () => Promise<string | undefined>) {
    if (busy || closed) return;
    busy = true;
    form.inert = true;
    try {
      const message = await action();
      if (!message) return close();
      error.textContent = message;
    } catch {
      error.textContent = '分组保存失败，请重试。';
    } finally {
      form.inert = false;
      busy = false;
    }
    error.hidden = false;
    name.focus();
  }
  if (options.remove) {
    const remove = makeButton('删除分组', 'site-dialog-button site-dialog-delete');
    const action = options.remove;
    remove.onclick = () => {
      if (window.confirm(`删除「${options.name}」？组内站点将移入「未分组」。`)) void write(action);
    };
    actions.append(remove);
  }
  actions.append(cancel, save);
  form.append(el('h2', '', title), label, error, actions);
  dialog.append(style, form);
  host.append(dialog);
  cancel.onclick = close;
  form.onsubmit = event => {
    event.preventDefault();
    void write(() => name.value.trim() ? options.save(name.value.trim()) : Promise.resolve('请输入分组名称。'));
  };
  dialog.oncancel = event => { event.preventDefault(); if (!busy) close(); };
  dialog.onclose = close;
  dialog.showModal();
  name.focus();
  name.select();
  return { close };
}
