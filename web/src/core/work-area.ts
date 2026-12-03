/**
 * 工作区域与层级计算（纯函数）。
 *
 * 输入插件清单中的 `workArea` 建议，输出挂载容器的内联样式；
 * 层级按列表序号叠加在 `PLUGIN_LAYER_Z_BASE` 之上。
 * 动态区域上报只做视口校验与收敛，不做静态冲突检测。
 */
import { PLUGIN_LAYER_Z_BASE } from '@shared';
import type { Rect, WorkAreaAnchor, WorkAreaSpec } from '@shared';

/** CSS 长度/尺寸安全校验，支持现代 CSS 表达式（calc/min/max/clamp/dvh 等），与 manifest.ts 保持一致。 */
const FORBIDDEN_CSS_VALUE = /[;{}<>\\]|url\s*\(|@import|expression\s*\(|javascript:|\/\*/i;

const KNOWN_ANCHORS: readonly WorkAreaAnchor[] = [
  'fullscreen',
  'top-left',
  'top-center',
  'top-right',
  'left-center',
  'center',
  'right-center',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

export type WorkAreaStyle = Record<string, string>;

/** 插件层 z-index：列表序号越大层级越高。 */
export function pluginZIndex(order: number): number {
  const normalized = Number.isFinite(order) ? Math.max(0, Math.trunc(order)) : 0;
  return PLUGIN_LAYER_Z_BASE + normalized;
}

function normalizeAnchor(anchor: WorkAreaAnchor | undefined): WorkAreaAnchor {
  return anchor && KNOWN_ANCHORS.includes(anchor) ? anchor : 'fullscreen';
}

function cssLength(value: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  // eslint-disable-next-line no-control-regex
  if (!trimmed || /[\u0000-\u001f]/.test(trimmed) || FORBIDDEN_CSS_VALUE.test(trimmed)) return null;
  return trimmed;
}

/** 偏移量：缺省或 `auto` 时按 `0px` 处理，避免生成非法 calc()。 */
function offsetLength(value: string | undefined): string {
  const length = cssLength(value);
  return length && length !== 'auto' ? length : '0px';
}

function hasOwnOffset(spec: WorkAreaSpec | undefined, key: 'offsetX' | 'offsetY'): boolean {
  return Boolean(spec && spec[key] !== undefined);
}

/**
 * 按 `workArea` 计算容器内联样式。未声明或锚点为 `fullscreen` 时铺满整层；
 * 其余锚点按四角 / 居中定位，宽高缺省为 `auto`。
 */
export function resolveWorkAreaStyle(workArea?: WorkAreaSpec): WorkAreaStyle {
  const anchor = normalizeAnchor(workArea?.anchor);
  const width = cssLength(workArea?.width);
  const height = cssLength(workArea?.height);
  const offsetX = offsetLength(workArea?.offsetX);
  const offsetY = offsetLength(workArea?.offsetY);
  // inset:auto 用于覆盖容器基础样式中的 inset:0，避免非全屏锚点被残留的
  // left/bottom 等属性把定位钉在左上角。
  const style: WorkAreaStyle = { position: 'absolute', inset: 'auto' };

  if (anchor === 'fullscreen') {
    if (hasOwnOffset(workArea, 'offsetX') || hasOwnOffset(workArea, 'offsetY')) {
      style.inset = `${offsetY} ${offsetX} ${offsetY} ${offsetX}`;
      style.width = width ?? 'auto';
      style.height = height ?? 'auto';
    } else {
      style.inset = '0';
      style.width = width ?? '100%';
      style.height = height ?? '100%';
    }
    return style;
  }

  switch (anchor) {
    case 'top-left':
      style.left = offsetX;
      style.top = offsetY;
      break;
    case 'top-center':
      style.left = '50%';
      style.top = offsetY;
      style.transform = `translateX(calc(-50% + ${offsetX}))`;
      break;
    case 'top-right':
      style.right = offsetX;
      style.top = offsetY;
      break;
    case 'left-center':
      style.left = offsetX;
      style.top = '50%';
      style.transform = `translateY(calc(-50% + ${offsetY}))`;
      break;
    case 'right-center':
      style.right = offsetX;
      style.top = '50%';
      style.transform = `translateY(calc(-50% + ${offsetY}))`;
      break;
    case 'bottom-left':
      style.left = offsetX;
      style.bottom = offsetY;
      break;
    case 'bottom-center':
      style.left = '50%';
      style.bottom = offsetY;
      style.transform = `translateX(calc(-50% + ${offsetX}))`;
      break;
    case 'bottom-right':
      style.right = offsetX;
      style.bottom = offsetY;
      break;
    case 'center':
      style.left = '50%';
      style.top = '50%';
      style.transform = `translate(calc(-50% + ${offsetX}), calc(-50% + ${offsetY}))`;
      break;
  }
  style.width = width ?? 'auto';
  style.height = height ?? 'auto';
  return style;
}

export interface ViewportSize {
  width: number;
  height: number;
}

/** 矩形是否完全落在视口内（含边界）。 */
export function isRectWithinViewport(rect: Rect | null | undefined, viewport: ViewportSize): boolean {
  if (!rect) return false;
  const values = [rect.x, rect.y, rect.width, rect.height, viewport.width, viewport.height];
  if (!values.every((value) => Number.isFinite(value))) return false;
  if (rect.width <= 0 || rect.height <= 0 || viewport.width <= 0 || viewport.height <= 0) return false;
  return (
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.width <= viewport.width &&
    rect.y + rect.height <= viewport.height
  );
}

/**
 * 动态区域上报前的视口校验：收敛到视口范围内；与视口无交集或数值非法时返回 null。
 * 该结果仅用于展示与调试，不参与冲突检测。
 */
export function normalizeWorkAreaRect(
  rect: Rect | null | undefined,
  viewport: ViewportSize,
): Rect | null {
  if (!rect) return null;
  const values = [rect.x, rect.y, rect.width, rect.height, viewport.width, viewport.height];
  if (!values.every((value) => Number.isFinite(value))) return null;
  if (rect.width <= 0 || rect.height <= 0 || viewport.width <= 0 || viewport.height <= 0) return null;
  const left = Math.max(0, rect.x);
  const top = Math.max(0, rect.y);
  const right = Math.min(viewport.width, rect.x + rect.width);
  const bottom = Math.min(viewport.height, rect.y + rect.height);
  if (right <= left || bottom <= top) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}
