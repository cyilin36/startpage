/**
 * 渲染与叠放：`#app` 下的插件栈、系统层挂载点与单个插件层的 Shadow DOM 容器。
 *
 * 结构（见 docs/architecture.md 第 4 节）：
 *
 *   #app
 *   ├─ #sp-plugin-stack        固定铺满视口，承载插件层（pointer-events:none）
 *   │   ├─ [层 0] z-index = 100 + 0，内部 attachShadow
 *   │   └─ [层 1] z-index = 100 + 1
 *   ├─ #sp-system-layer        z-index = SYSTEM_LAYER_Z_INDEX（系统层界面自行定位 fixed 层）
 *   └─ #sp-toast-layer         z-index = SYSTEM_LAYER_Z_INDEX + 10（由 ToastLayer 创建）
 *
 * 每个插件层默认 `pointer-events: none`，插件对可交互元素显式设置 `auto`，
 * 从而让留白区域穿透到下层插件。
 */
import { SYSTEM_LAYER_Z_INDEX } from '@shared';
import type { WorkAreaSpec } from '@shared';
import { pluginZIndex, resolveWorkAreaStyle, type WorkAreaStyle } from './work-area';

export const PLUGIN_STACK_ID = 'sp-plugin-stack';
export const SYSTEM_LAYER_ID = 'sp-system-layer';

/**
 * Shadow DOM 内的基础样式：重置、字体、主题变量回退、指针穿透与错误卡片。
 * 颜色一律引用全局主题变量（继承穿透 Shadow），并给出合理 fallback。
 */
export const BASE_SHADOW_CSS = `
:host { display: block; }
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
.sp-container {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  color: var(--sp-fg, #1f2328);
  font-family: var(--sp-font, system-ui, -apple-system, 'Segoe UI', 'Noto Sans SC', sans-serif);
  font-size: 14px;
  line-height: 1.5;
  overflow: visible;
}
.sp-error-host {
  position: absolute;
  top: 24px;
  left: 50%;
  transform: translateX(-50%);
  width: min(420px, calc(100vw - 32px));
  pointer-events: none;
}
.sp-error-host[hidden] { display: none; }
.sp-error-card {
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border-radius: var(--sp-radius, 12px);
  background: var(--sp-card-bg, #ffffff);
  color: var(--sp-fg, #1f2328);
  border: 1px solid var(--sp-card-border, rgba(31, 35, 40, 0.12));
  border-left: 3px solid var(--sp-danger, #d83931);
  box-shadow: var(--sp-shadow, 0 8px 30px rgba(15, 23, 42, 0.16));
  font-family: var(--sp-font, system-ui, -apple-system, 'Segoe UI', 'Noto Sans SC', sans-serif);
  font-size: 14px;
  line-height: 1.5;
}
.sp-error-card__title { font-size: 15px; font-weight: 600; color: var(--sp-danger, #d83931); }
.sp-error-card__body { word-break: break-word; white-space: pre-wrap; }
.sp-error-card__hint { font-size: 12px; color: var(--sp-fg-muted, #646a73); }
.sp-error-card__actions { display: flex; gap: 8px; justify-content: flex-end; }
.sp-error-card__button {
  pointer-events: auto;
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  padding: 6px 14px;
  border-radius: calc(var(--sp-radius, 12px) - 4px);
  border: 1px solid var(--sp-border, rgba(31, 35, 40, 0.14));
  background: var(--sp-bg-elevated, #ffffff);
  color: var(--sp-fg, #1f2328);
}
.sp-error-card__button:hover { border-color: var(--sp-accent, #3370ff); }
.sp-error-card__button--danger {
  border-color: var(--sp-danger, #d83931);
  color: var(--sp-danger, #d83931);
}
`;

export interface ErrorCardOptions {
  title: string;
  message: string;
  hint?: string;
  actions: ReadonlyArray<{ label: string; danger?: boolean; onClick: () => void }>;
}

function applyStyle(element: HTMLElement, style: Record<string, string>): void {
  for (const [property, value] of Object.entries(style)) {
    element.style.setProperty(
      property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
      value,
    );
  }
}

function ensureMountElement(
  documentImpl: Document,
  parent: HTMLElement,
  id: string,
  style: Record<string, string>,
  tag = 'div',
): HTMLElement {
  const existing = documentImpl.getElementById(id);
  if (existing) return existing;
  const element = documentImpl.createElement(tag);
  element.id = id;
  applyStyle(element, style);
  parent.appendChild(element);
  return element;
}

// 系统层的 CSS 无法穿过 Shadow DOM，只把可见的自定义模态框状态同步到层节点。
// 原生 showModal() 已由浏览器放在顶层，无需额外处理。
function observePluginModal(layer: HTMLElement, container: HTMLElement): () => void {
  const mobile = layer.ownerDocument.defaultView?.matchMedia?.('(max-width: 760px), (pointer: coarse)');
  const selector = '[aria-modal="true"]:is([role="dialog"], [role="alertdialog"], dialog[open])';
  function syncModal(): void {
    const visible = Array.from(container.querySelectorAll(selector)).some((dialog) =>
      !dialog.closest('[hidden], [aria-hidden="true"]') &&
      (dialog.checkVisibility?.({ visibilityProperty: true }) ?? dialog.getClientRects().length > 0),
    );
    layer.toggleAttribute('data-sp-modal-open', visible);
  }
  const observer = new MutationObserver(syncModal);
  function syncViewport(): void {
    if (!mobile?.matches) {
      observer.disconnect();
      layer.removeAttribute('data-sp-modal-open');
      return;
    }
    observer.observe(container, {
      subtree: true,
      childList: true,
      attributeFilter: ['hidden', 'aria-hidden', 'aria-modal', 'role', 'open', 'class', 'style'],
    });
    syncModal();
  }
  mobile?.addEventListener('change', syncViewport);
  syncViewport();
  return () => {
    mobile?.removeEventListener('change', syncViewport);
    observer.disconnect();
  };
}

/** 单个插件层：层 div + ShadowRoot + 挂载容器 + 错误卡片宿主。 */
export class PluginLayerView {
  readonly id: string;
  readonly layer: HTMLElement;
  readonly shadow: ShadowRoot;
  readonly container: HTMLElement;
  readonly errorHost: HTMLElement;
  private readonly styleElement: HTMLStyleElement;
  private readonly stopObservingModal: () => void;

  constructor(stack: HTMLElement, id: string) {
    const documentImpl = stack.ownerDocument;
    this.id = id;
    this.layer = documentImpl.createElement('div');
    this.layer.className = 'sp-plugin-layer';
    this.layer.dataset.pluginId = id;
    applyStyle(this.layer, {
      position: 'fixed',
      inset: '0',
      pointerEvents: 'none',
    });

    this.shadow = this.layer.attachShadow({ mode: 'open' });
    this.styleElement = documentImpl.createElement('style');
    this.styleElement.textContent = BASE_SHADOW_CSS;
    this.shadow.appendChild(this.styleElement);

    this.container = documentImpl.createElement('div');
    this.container.className = 'sp-container';
    this.shadow.appendChild(this.container);
    this.stopObservingModal = observePluginModal(this.layer, this.container);

    this.errorHost = documentImpl.createElement('div');
    this.errorHost.className = 'sp-error-host';
    this.errorHost.hidden = true;
    this.shadow.appendChild(this.errorHost);

    stack.appendChild(this.layer);
  }

  /** 设置层级：z-index = PLUGIN_LAYER_Z_BASE + 列表序号。 */
  setOrder(order: number): void {
    this.layer.style.zIndex = String(pluginZIndex(order));
  }

  /** 按 `workArea` 应用容器样式；未声明时铺满整层。 */
  setWorkArea(workArea?: WorkAreaSpec): void {
    this.container.removeAttribute('style');
    const style: WorkAreaStyle = resolveWorkAreaStyle(workArea);
    applyStyle(this.container, style);
  }

  /** 插件运行异常时在 Shadow 内渲染错误卡片，并隐藏插件容器。 */
  showErrorCard(options: ErrorCardOptions): HTMLElement {
    const documentImpl = this.errorHost.ownerDocument;
    this.errorHost.replaceChildren();

    const card = documentImpl.createElement('div');
    card.className = 'sp-error-card';
    card.dataset.pluginId = this.id;

    const title = documentImpl.createElement('div');
    title.className = 'sp-error-card__title';
    title.textContent = options.title;
    card.appendChild(title);

    const body = documentImpl.createElement('div');
    body.className = 'sp-error-card__body';
    body.textContent = options.message;
    card.appendChild(body);

    if (options.hint) {
      const hint = documentImpl.createElement('div');
      hint.className = 'sp-error-card__hint';
      hint.textContent = options.hint;
      card.appendChild(hint);
    }

    const actions = documentImpl.createElement('div');
    actions.className = 'sp-error-card__actions';
    options.actions.forEach((action) => {
      const button = documentImpl.createElement('button');
      button.type = 'button';
      button.className = action.danger
        ? 'sp-error-card__button sp-error-card__button--danger'
        : 'sp-error-card__button';
      button.textContent = action.label;
      button.addEventListener('click', () => {
        try {
          action.onClick();
        } catch (error) {
          console.error(`[startpage] 错误卡片操作失败（${this.id}）`, error);
        }
      });
      actions.appendChild(button);
    });
    card.appendChild(actions);

    this.errorHost.hidden = false;
    this.errorHost.appendChild(card);
    this.container.hidden = true;
    return card;
  }

  /** 移除错误卡片，恢复插件容器显示。 */
  clearErrorCard(): void {
    this.errorHost.replaceChildren();
    this.errorHost.hidden = true;
    this.container.hidden = false;
  }

  dispose(): void {
    this.stopObservingModal();
    this.layer.remove();
  }
}

/** `#app` 下的插件栈与系统层挂载点。 */
export class LayerStack {
  readonly root: HTMLElement;
  readonly pluginStack: HTMLElement;
  readonly systemLayer: HTMLElement;
  private readonly documentImpl: Document;
  private readonly views = new Map<string, PluginLayerView>();

  constructor(root: HTMLElement) {
    this.root = root;
    this.documentImpl = root.ownerDocument;

    this.pluginStack = ensureMountElement(this.documentImpl, root, PLUGIN_STACK_ID, {
      position: 'fixed',
      inset: '0',
      pointerEvents: 'none',
      zIndex: '0',
    });

    this.systemLayer = ensureMountElement(this.documentImpl, root, SYSTEM_LAYER_ID, {
      position: 'fixed',
      inset: '0',
      zIndex: String(SYSTEM_LAYER_Z_INDEX),
      pointerEvents: 'none',
    });
  }

  /** 取得或创建插件层。 */
  getOrCreate(id: string): PluginLayerView {
    const existing = this.views.get(id);
    if (existing) return existing;
    const view = new PluginLayerView(this.pluginStack, id);
    this.views.set(id, view);
    return view;
  }

  get(id: string): PluginLayerView | undefined {
    return this.views.get(id);
  }

  has(id: string): boolean {
    return this.views.has(id);
  }

  /** 当前拥有层的插件 ID（创建顺序）。 */
  keys(): string[] {
    return [...this.views.keys()];
  }

  /** 按给定顺序刷新所有层的 z-index。 */
  applyOrder(ids: readonly string[]): void {
    ids.forEach((id, index) => {
      this.views.get(id)?.setOrder(index);
    });
  }

  remove(id: string): void {
    const view = this.views.get(id);
    if (!view) return;
    view.dispose();
    this.views.delete(id);
  }

  clear(): void {
    for (const view of this.views.values()) view.dispose();
    this.views.clear();
  }

  /** 移除 `keep` 之外的层，用于与当前可运行插件集合对齐。 */
  retain(keep: ReadonlySet<string>): void {
    for (const id of [...this.views.keys()]) {
      if (!keep.has(id)) this.remove(id);
    }
  }
}
