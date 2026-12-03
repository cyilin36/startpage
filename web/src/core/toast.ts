/**
 * 轻量提示（toast）容器。
 *
 * 固定位于系统层之上（`SYSTEM_LAYER_Z_INDEX + 10`），不拦截指针事件；
 * 用于插件 `ctx.toast` 与核心运行时的非阻断提示。颜色使用全局主题变量。
 */
import { SYSTEM_LAYER_Z_INDEX } from '@shared';

export const TOAST_LAYER_ID = 'sp-toast-layer';
export const TOAST_Z_INDEX = SYSTEM_LAYER_Z_INDEX + 10;
export const TOAST_DURATION_MS = 3200;

export type ToastTone = 'info' | 'success' | 'warn' | 'error';

const TONE_COLORS: Record<ToastTone, string> = {
  info: 'var(--sp-accent, #3370ff)',
  success: 'var(--sp-success, #187a4c)',
  warn: 'var(--sp-warning, #b26400)',
  error: 'var(--sp-danger, #d83931)',
};

function applyStyle(element: HTMLElement, style: Partial<CSSStyleDeclaration>): void {
  Object.assign(element.style, style);
}

export class ToastLayer {
  private readonly container: HTMLElement;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  constructor(root: HTMLElement, documentImpl: Document = root.ownerDocument) {
    let container = documentImpl.getElementById(TOAST_LAYER_ID);
    if (!container) {
      container = documentImpl.createElement('div');
      container.id = TOAST_LAYER_ID;
      applyStyle(container, {
        position: 'fixed',
        left: '0',
        right: '0',
        bottom: '24px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '8px',
        zIndex: String(TOAST_Z_INDEX),
        pointerEvents: 'none',
        padding: '0 16px',
      });
      container.setAttribute('aria-live', 'polite');
      container.setAttribute('role', 'status');
      root.appendChild(container);
    }
    this.container = container;
  }

  show(message: string, tone: ToastTone = 'info', duration = TOAST_DURATION_MS): () => void {
    const doc = this.container.ownerDocument;
    const item = doc.createElement('div');
    item.className = `sp-toast sp-toast--${tone}`;
    item.textContent = message;
    item.setAttribute('role', 'status');
    applyStyle(item, {
      pointerEvents: 'auto',
      maxWidth: 'min(520px, calc(100vw - 32px))',
      padding: '10px 16px',
      borderRadius: 'var(--sp-radius, 12px)',
      background: 'var(--sp-card-bg, #ffffff)',
      color: 'var(--sp-fg, #1f2328)',
      border: `1px solid ${TONE_COLORS[tone]}`,
      boxShadow: 'var(--sp-shadow, 0 8px 30px rgba(15, 23, 42, 0.16))',
      fontFamily: 'var(--sp-font, system-ui, sans-serif)',
      fontSize: '14px',
      lineHeight: '1.5',
      wordBreak: 'break-word',
    });

    let removed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const remove = (): void => {
      if (removed) return;
      removed = true;
      if (timer !== null) {
        clearTimeout(timer);
        this.timers.delete(timer);
        timer = null;
      }
      item.remove();
    };

    if (duration > 0) {
      timer = setTimeout(() => {
        const current = timer;
        timer = null;
        if (current !== null) this.timers.delete(current);
        remove();
      }, duration);
      this.timers.add(timer);
    }

    this.container.appendChild(item);
    return remove;
  }

  clear(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.container.replaceChildren();
  }

  dispose(): void {
    this.clear();
    this.container.remove();
  }
}
