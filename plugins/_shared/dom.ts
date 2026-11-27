/**
 * 三个内置基础插件共用的 DOM 与样式辅助。
 *
 * 只提供创建节点、注入样式、弹层、图标降级与本地存储等通用能力；
 * 不感知任何插件的业务配置，也不读写本插件子树之外的 DOM。
 * 本模块不含插件清单，因此不会被构建脚本当作插件入口。
 */
import type { ResolvedIcon } from '@shared';

/** 插件按钮与图标使用的内联 SVG（`currentColor`，随主题变量着色）。 */
export const SVG_ICONS = {
  search:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/></svg>',
  arrow:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>',
  background:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.4"/><circle cx="8.6" cy="9.4" r="1.3"/><path d="m4.2 17.4 4.6-4.6 3.4 3.4 2.9-2.9 4.7 4.7"/></svg>',
  chevron:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  edit:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4l10-10a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></svg>',
  trash:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7M14 10v7"/></svg>',
  settings:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/></svg>',
  close:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  check:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4 10-10"/></svg>',
  grip:
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="5" r="1.6"/><circle cx="15" cy="5" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="19" r="1.6"/><circle cx="15" cy="19" r="1.6"/></svg>',
  globe:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4" ry="10"/><path d="M2 12h20"/></svg>',
  network:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="16" y="16" width="6" height="6" rx="1"/><path d="M12 8v4M5 16v-4h14v4"/></svg>',
  more:
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
  plus:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
} as const;

export type IconName = keyof typeof SVG_ICONS;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function makeButton(label: string, className = 'btn', title = ''): HTMLButtonElement {
  const button = el('button', className, label);
  button.type = 'button';
  if (title) button.title = title;
  return button;
}

export function svgIcon(name: IconName, className = 'icon'): HTMLSpanElement {
  const span = el('span', className);
  span.innerHTML = SVG_ICONS[name];
  return span;
}

/** 将样式注入插件自己的 Shadow Root，避免污染其他插件。 */
export function injectStyles(container: HTMLElement, css: string): void {
  const root = container.getRootNode() as ShadowRoot;
  const style = document.createElement('style');
  style.textContent = css;
  root.appendChild(style);
}

/** 为满屏布局提供定位上下文；不改变核心分配的尺寸。 */
export function ensurePositioned(container: HTMLElement): void {
  const view = container.ownerDocument.defaultView;
  const position = view?.getComputedStyle(container).position;
  if (!position || position === 'static') container.style.position = 'relative';
}

/** 以整组内联样式替换元素的 style，避免残留上一次的键。 */
export function applyInlineStyle(element: HTMLElement, style: Record<string, string>): void {
  element.removeAttribute('style');
  Object.assign(element.style, style);
}

/**
 * 切换元素可见性：同时设置 `hidden` 属性与 `.hidden` 类，
 * 使属性检查与样式选择器两种判断方式保持一致。
 */
export function setHidden(node: HTMLElement, hidden: boolean): void {
  node.hidden = hidden;
  node.classList.toggle('hidden', hidden);
}

/** 与 `localStorage` 同构的最小接口，便于在测试中替换。 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function safeLocalStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/** 事件的完整传播路径；Shadow DOM 中的事件只有 composed 事件才会跨边界。 */
export function eventPath(event: Event): EventTarget[] {
  return typeof event.composedPath === 'function' ? event.composedPath() : [];
}

/** 事件路径中是否包含指定节点（用于跨 Shadow DOM 边界识别自身元素）。 */
export function eventPathIncludes(event: Event, node: EventTarget | null | undefined): boolean {
  if (!node) return false;
  return eventPath(event).includes(node);
}

/**
 * 事件是否发生可编辑控件上。监听器挂在 document 上时，Shadow DOM 内的
 * 事件会被重定向到宿主元素，必须沿 composedPath 判断，避免抢占输入。
 */
export function isEditableEvent(event: Event): boolean {
  const path = eventPath(event);
  if (path.length === 0) return isEditableTarget(event.target);
  for (const node of path) {
    if (!(node instanceof HTMLElement)) continue;
    const tag = node.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || node.isContentEditable) {
      return true;
    }
  }
  return false;
}

export interface IconNodeOptions {
  /** 图标外层容器类名，默认 `site-icon`。 */
  wrapperClass?: string;
  /** 图片类名，默认 `site-icon-img`。 */
  imageClass?: string;
  /** 文字降级类名，默认 `site-icon-text`。 */
  textClass?: string;
}

/**
 * 创建图标节点：图片加载失败或图标无法解析时降级为文字占位。
 * 远程图标地址由 `resolveIcon` 统一改写为同源代理。
 */
export function createIconNode(icon: ResolvedIcon, options: IconNodeOptions = {}): HTMLSpanElement {
  const wrapper = el('span', options.wrapperClass ?? 'site-icon');
  const textClass = options.textClass ?? 'site-icon-text';
  if (icon.kind === 'image') {
    const img = el('img', options.imageClass ?? 'site-icon-img');
    if (icon.iconify) img.classList.add('is-iconify');
    img.src = icon.src;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => {
      wrapper.replaceChildren(el('span', textClass, icon.text));
    });
    wrapper.append(img);
  } else {
    wrapper.append(el('span', textClass, icon.text));
  }
  return wrapper;
}

/** 浮层控制器：优先使用 Popover API 进入顶层，环境不支持时退化为普通定位元素。 */
export interface Overlay {
  readonly element: HTMLElement;
  isOpen(): boolean;
  show(): void;
  hide(): void;
  toggle(): void;
  dispose(): void;
}

export interface OverlayOptions {
  /** 打开 / 关闭状态变化时回调。 */
  onToggle?(open: boolean): void;
}

interface ToggleLikeEvent extends Event {
  newState?: string;
}

function supportsPopover(): boolean {
  if (typeof HTMLElement === 'undefined') return false;
  return typeof HTMLElement.prototype.showPopover === 'function';
}

/**
 * 创建浮层控制器。支持 Popover API 的浏览器中浮层进入顶层，
 * 避免被顺序更靠上的插件层遮挡；否则以普通绝对定位元素展示。
 */
export function createOverlay(element: HTMLElement, options: OverlayOptions = {}): Overlay {
  const usesPopover = supportsPopover();
  let open = false;

  setHidden(element, true);
  if (usesPopover) element.setAttribute('popover', 'manual');

  const onToggle = (event: Event): void => {
    const state = (event as ToggleLikeEvent).newState;
    if (state !== 'closed' || !open) return;
    open = false;
    setHidden(element, true);
    options.onToggle?.(false);
  };
  if (usesPopover) element.addEventListener('toggle', onToggle);

  const show = (): void => {
    if (open) return;
    open = true;
    setHidden(element, false);
    if (usesPopover) {
      try {
        element.showPopover();
      } catch {
        /* 环境不支持顶层时仍按普通元素展示。 */
      }
    }
    options.onToggle?.(true);
  };

  const hide = (): void => {
    if (!open) return;
    open = false;
    setHidden(element, true);
    if (usesPopover) {
      try {
        if (element.matches(':popover-open')) element.hidePopover();
      } catch {
        /* 忽略关闭失败。 */
      }
    }
    options.onToggle?.(false);
  };

  return {
    element,
    isOpen: () => open,
    show,
    hide,
    toggle: () => (open ? hide() : show()),
    dispose: () => {
      if (usesPopover) element.removeEventListener('toggle', onToggle);
      hide();
    },
  };
}

export interface OverlayDismissOptions {
  /** 触发按钮：点击它由按钮自身切换，不按「点击外部」处理。 */
  trigger?: HTMLElement | null;
  /** 是否由本方法处理 Esc 关闭，默认 `true`。 */
  handleEscape?: boolean;
}

/** 绑定「点击浮层外部 / Esc 关闭」；返回取消绑定的函数。 */
export function bindOverlayDismiss(
  overlay: Overlay,
  options: OverlayDismissOptions = {},
): () => void {
  const doc = overlay.element.ownerDocument;
  const { trigger = null, handleEscape = true } = options;

  const onPointerDown = (event: PointerEvent): void => {
    if (!overlay.isOpen()) return;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    if (path.includes(overlay.element)) return;
    if (trigger && path.includes(trigger)) return;
    overlay.hide();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!handleEscape || event.key !== 'Escape' || !overlay.isOpen()) return;
    overlay.hide();
  };

  doc.addEventListener('pointerdown', onPointerDown, true);
  doc.addEventListener('keydown', onKeyDown);
  return () => {
    doc.removeEventListener('pointerdown', onPointerDown, true);
    doc.removeEventListener('keydown', onKeyDown);
  };
}
