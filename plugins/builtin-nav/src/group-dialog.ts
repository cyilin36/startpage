import { LIMITS, UNGROUPED_NAME } from '@shared';
import { el, makeButton } from '../../_shared/dom';
import { NAV_DIALOG_STYLES } from './nav-dialog-style';

interface Options {
  name?: string;
  save(name: string): Promise<string | undefined>;
  onRemove?(): void;
  onClose(): void;
}

interface GroupRemovalOptions {
  name: string;
  count: number;
  onRemove(mode: 'keep' | 'delete'): Promise<string | undefined>;
  onClose(): void;
}

function groupDialog(host: HTMLElement, title: string, onClose: () => void) {
  const dialog = el('dialog', 'site-dialog group-dialog');
  dialog.setAttribute('aria-label', title);
  const style = el('style');
  style.textContent = NAV_DIALOG_STYLES;
  const form = el('form');
  const error = el('p', 'site-dialog-error');
  error.setAttribute('role', 'alert');
  error.hidden = true;
  const actions = el('div', 'site-dialog-actions');
  const cancel = makeButton('取消', 'site-dialog-button');
  actions.append(cancel);
  form.append(el('h2', '', title), error, actions);
  dialog.append(style, form);
  host.append(dialog);

  let busy = false;
  let closed = false;
  const available = () => !busy && !closed;
  function close() {
    if (closed) return;
    closed = true;
    if (dialog.open) dialog.close();
    dialog.remove();
    onClose();
  }
  async function write(action: () => Promise<string | undefined>, fallback: string, focusOnError: HTMLElement) {
    if (!available()) return;
    busy = true;
    error.hidden = true;
    form.inert = true;
    dialog.setAttribute('aria-busy', 'true');
    let message: string | undefined;
    try {
      message = await action();
    } catch {
      message = fallback;
    }
    if (closed) return;
    if (message === undefined) return close();
    error.textContent = message || fallback;
    busy = false;
    form.inert = false;
    dialog.removeAttribute('aria-busy');
    error.hidden = false;
    focusOnError.focus();
  }
  cancel.onclick = () => { if (available()) close(); };
  dialog.oncancel = event => { event.preventDefault(); if (available()) close(); };
  dialog.onclose = close;
  dialog.onkeydown = event => { if (event.key === 'Escape') event.stopPropagation(); };
  return { dialog, form, error, actions, cancel, available, write, close };
}

export function openGroupDialog(host: HTMLElement, options: Options): { close(): void } {
  const title = options.name === undefined ? '新增分组' : '编辑分组';
  const { dialog, form, error, actions, available, write, close } = groupDialog(host, title, options.onClose);
  const label = el('label', 'site-dialog-field', '分组名称');
  const name = el('input', 'site-dialog-input');
  name.name = 'groupName';
  name.value = options.name ?? '';
  name.maxLength = LIMITS.nameLength;
  name.required = true;
  label.append(name);
  error.before(label);
  if (options.onRemove) {
    const remove = makeButton('删除分组', 'site-dialog-button site-dialog-delete');
    remove.onclick = () => { if (available()) options.onRemove?.(); };
    actions.prepend(remove);
  }
  const save = makeButton('保存', 'site-dialog-button site-dialog-save');
  save.type = 'submit';
  actions.append(save);
  form.onsubmit = event => {
    event.preventDefault();
    const value = name.value.trim();
    void write(() => value ? options.save(value) : Promise.resolve('请输入分组名称。'), '分组保存失败，请重试。', name);
  };
  dialog.showModal();
  name.focus();
  name.select();
  return { close };
}

let serial = 0;
export function openGroupRemovalDialog(host: HTMLElement, options: GroupRemovalOptions): { close(): void } {
  const { dialog, form, error, actions, cancel, write, close } = groupDialog(host, '删除分组', options.onClose);
  dialog.classList.add('group-removal-dialog');
  const { name, count } = options;
  const text = el('p', 'group-removal-description');
  text.textContent = count > 0
    ? `分组「${name}」包含 ${count} 个站点。保留的站点将移入「${UNGROUPED_NAME}」；若该分组不存在，会自动创建。选择「一并删除」将删除分组和这 ${count} 个站点。`
    : `分组「${name}」为空。确认删除此分组？`;
  text.id = `nav-group-removal-${++serial}`;
  dialog.setAttribute('aria-describedby', text.id);
  error.before(text);
  function action(label: string, mode: 'keep' | 'delete', className = '') {
    const button = makeButton(label, `site-dialog-button ${className}`.trimEnd());
    button.onclick = () => { void write(() => options.onRemove(mode), '分组删除失败，请重试。', cancel); };
    actions.append(button);
  }
  if (count > 0) {
    action('保留站点', 'keep');
    action('一并删除', 'delete', 'site-dialog-delete');
  } else {
    action('确认删除', 'keep', 'site-dialog-delete');
  }
  form.onsubmit = event => event.preventDefault();
  cancel.autofocus = true;
  dialog.showModal();
  cancel.focus({ preventScroll: true });
  return { close };
}
