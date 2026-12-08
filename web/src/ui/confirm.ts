/**
 * 系统层内置确认对话框：用于卸载插件、恢复默认等破坏性操作。
 *
 * 不使用 `window.confirm`，保证样式统一且可在 jsdom 中测试。
 */
import type { ConfirmOptions } from './context';
import { el } from './dom';

export interface ConfirmController {
  readonly element: HTMLElement;
  readonly isOpen: boolean;
  ask(options: ConfirmOptions): Promise<boolean>;
  /** 取消当前确认（例如按下 Esc）。 */
  cancel(): void;
  destroy(): void;
}

let sequence = 0;

function focusable(container: HTMLElement): HTMLElement[] {
  const nodes = container.querySelectorAll<HTMLElement>(
    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
  );
  return Array.from(nodes).filter(
    (node) =>
      !node.hasAttribute('disabled') &&
      !node.hasAttribute('hidden') &&
      node.getAttribute('aria-hidden') !== 'true',
  );
}

export function createConfirmController(): ConfirmController {
  const layer = el('div', 'sp-confirm-layer');
  layer.hidden = true;
  layer.dataset.role = 'confirm-layer';

  const dialog = el('div', 'sp-confirm');
  dialog.tabIndex = -1;
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-modal', 'true');
  layer.appendChild(dialog);

  let resolvePending: ((value: boolean) => void) | null = null;
  let returnFocus: HTMLElement | null = null;
  let confirmButton: HTMLButtonElement | null = null;

  const close = (value: boolean): void => {
    if (layer.hidden && !resolvePending) return;
    const resolve = resolvePending;
    resolvePending = null;
    layer.hidden = true;
    dialog.replaceChildren();
    confirmButton = null;
    const target = returnFocus;
    returnFocus = null;
    if (target?.isConnected && target !== document.body && !target.matches(':disabled')) {
      target.focus();
    } else {
      // 触发按钮可能已被禁用或移除，保留设置页内的键盘焦点。
      layer.parentElement?.focus();
    }
    resolve?.(value);
  };

  layer.addEventListener('keydown', (event: KeyboardEvent) => {
    if (layer.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(false);
      return;
    }
    if (event.key !== 'Tab') return;
    const nodes = focusable(dialog);
    if (nodes.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && (active === first || !nodes.some((node) => node === active))) {
      event.preventDefault();
      last.focus();
    }
  });

  const controller: ConfirmController = {
    element: layer,
    get isOpen(): boolean {
      return !layer.hidden && resolvePending !== null;
    },
    ask(options: ConfirmOptions): Promise<boolean> {
      if (resolvePending) close(false);
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.replaceChildren();

      const titleId = `sp-confirm-title-${(sequence += 1)}`;
      const title = el('h3', 'sp-confirm-title', options.title);
      title.id = titleId;
      dialog.setAttribute('aria-labelledby', titleId);
      dialog.setAttribute('aria-describedby', `${titleId}-message`);

      const message = el('p', 'sp-confirm-message', options.message);
      message.id = `${titleId}-message`;

      const actions = el('div', 'sp-confirm-actions');
      const cancelButton = el('button', 'sp-btn', options.cancelLabel ?? '取消');
      cancelButton.type = 'button';
      cancelButton.dataset.action = 'confirm-cancel';
      cancelButton.addEventListener('click', () => close(false));

      confirmButton = el(
        'button',
        options.danger ? 'sp-btn sp-btn-danger' : 'sp-btn sp-btn-primary',
        options.confirmLabel ?? '确认',
      );
      confirmButton.type = 'button';
      confirmButton.dataset.action = 'confirm-accept';
      confirmButton.addEventListener('click', () => close(true));

      actions.append(cancelButton, confirmButton);
      dialog.append(title, message, actions);
      layer.hidden = false;
      dialog.scrollTop = 0;
      dialog.scrollLeft = 0;
      confirmButton.focus();

      return new Promise<boolean>((resolve) => {
        resolvePending = resolve;
      });
    },
    cancel(): void {
      close(false);
    },
    destroy(): void {
      close(false);
      layer.remove();
    },
  };

  return controller;
}
