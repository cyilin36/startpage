/**
 * 系统层轻提示：固定于视口底部，自动消失，不阻挡交互。
 */
import type { Tone } from './context';
import { el } from './dom';

export interface ToastService {
  show(message: string, tone?: Tone): void;
  destroy(): void;
}

const MAX_VISIBLE = 4;
const DURATION_MS = 3200;

export function createToastService(container: HTMLElement): ToastService {
  const timers = new Set<ReturnType<typeof setTimeout>>();

  function remove(node: HTMLElement): void {
    node.remove();
  }

  return {
    show(message: string, tone: Tone = 'info'): void {
      const node = el('div', `sp-toast sp-toast-${tone}`, message);
      node.setAttribute('role', tone === 'error' ? 'alert' : 'status');
      container.appendChild(node);
      while (container.children.length > MAX_VISIBLE) {
        const oldest = container.firstElementChild;
        if (!(oldest instanceof HTMLElement)) break;
        remove(oldest);
      }
      const timer = setTimeout(() => {
        timers.delete(timer);
        remove(node);
      }, DURATION_MS);
      timers.add(timer);
    },
    destroy(): void {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      container.replaceChildren();
    },
  };
}
