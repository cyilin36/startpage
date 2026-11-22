/**
 * 轻量 DOM 与展示辅助函数。全部基于浏览器原生 API，不依赖第三方库。
 */
import { BASE_IDENTIFIERS, truncate } from '@shared';
import type { PluginRunState, PluginSource } from '@shared';

/** 创建元素并设置类名与文本。 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 批量设置属性；值为 null/undefined/false 时移除该属性。 */
export function setAttrs(
  node: Element,
  attrs: Record<string, string | number | boolean | null | undefined>,
): void {
  for (const [name, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) node.removeAttribute(name);
    else node.setAttribute(name, value === true ? '' : String(value));
  }
}

/** 清空子节点。 */
export function clear(node: Element): void {
  node.replaceChildren();
}

/** 追加子节点，忽略 null/undefined。 */
export function append(
  parent: Node,
  ...children: ReadonlyArray<Node | string | null | undefined>
): void {
  for (const child of children) {
    if (child === null || child === undefined) continue;
    parent.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
}

/** 错误对象转可读文本。 */
export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

const PLUGIN_STATE_LABEL: Record<PluginRunState, string> = {
  idle: '未加载',
  loading: '加载中',
  ready: '就绪',
  degraded: '降级',
  disabled: '已禁用',
  missing: '缺失',
};

export type BadgeTone = 'good' | 'warn' | 'bad' | 'info' | 'muted';

const PLUGIN_STATE_TONE: Record<PluginRunState, BadgeTone> = {
  idle: 'muted',
  loading: 'info',
  ready: 'good',
  degraded: 'warn',
  disabled: 'muted',
  missing: 'bad',
};

export function pluginStateLabel(state: PluginRunState): string {
  return PLUGIN_STATE_LABEL[state] ?? state;
}

export function pluginStateTone(state: PluginRunState): BadgeTone {
  return PLUGIN_STATE_TONE[state] ?? 'muted';
}

/** 状态徽标节点。 */
export function pluginStateBadge(state: PluginRunState): HTMLElement {
  const badge = el('span', `sp-badge sp-badge-${pluginStateTone(state)}`, pluginStateLabel(state));
  badge.dataset.state = state;
  badge.title = `运行状态：${pluginStateLabel(state)}`;
  return badge;
}

/** 标识是否为基础标识。 */
export function isBaseIdentifier(identifier: string): boolean {
  return (BASE_IDENTIFIERS as readonly string[]).includes(identifier);
}

/** 来源展示文本：内置插件统一显示为「内置」，其余为原始来源地址。 */
export function sourceLabel(source: PluginSource): string {
  if (source === 'builtin' || source.startsWith('builtin:')) return '内置';
  return source;
}

export function formatSource(source: PluginSource, max = 56): string {
  const label = sourceLabel(source);
  return label === '内置' ? label : truncate(label, max);
}

/** 字节数展示。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '未知大小';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** ISO 时间展示；无法解析时原样返回。 */
export function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return date.toLocaleString('zh-CN', { hour12: false });
  } catch {
    return date.toISOString();
  }
}

interface BusyButtonState {
  idleText: string;
  idleDisabled: boolean;
}

const busyButtons = new WeakMap<HTMLButtonElement, BusyButtonState>();

/** 切换按钮忙碌态，恢复时还原原文本与禁用状态。 */
export function setBusy(button: HTMLButtonElement, busy: boolean, busyText = '处理中…'): void {
  if (busy) {
    if (!busyButtons.has(button)) {
      busyButtons.set(button, { idleText: button.textContent ?? '', idleDisabled: button.disabled });
    }
    button.disabled = true;
    button.textContent = busyText;
    return;
  }
  const saved = busyButtons.get(button);
  if (!saved) return;
  busyButtons.delete(button);
  button.disabled = saved.idleDisabled;
  button.textContent = saved.idleText;
}

/** 齿轮图标（内联 SVG，避免额外资源请求）。 */
export function gearIcon(): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  setAttrs(svg, {
    viewBox: '0 0 24 24',
    width: 22,
    height: 22,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.7,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
    class: 'sp-fab-icon',
  });
  const path = document.createElementNS(NS, 'path');
  path.setAttribute(
    'd',
    'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
  );
  const circle = document.createElementNS(NS, 'circle');
  setAttrs(circle, { cx: 12, cy: 12, r: 3 });
  svg.append(path, circle);
  return svg;
}
