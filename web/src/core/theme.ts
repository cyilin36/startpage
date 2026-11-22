/**
 * 主题控制：light / dark。
 *
 * - 默认跟随 `prefers-color-scheme`；
 * - 用户选择持久化到 `localStorage`（`THEME_STORAGE_KEY`）；
 * - 以 `document.documentElement.dataset.theme` 标记当前主题，并注入全局 CSS 变量。
 *   自定义属性会穿透 Shadow DOM 继承，插件与系统层统一使用 `var(--sp-*)`，无需感知主题实现。
 *
 * 变量名遵循跨模块约定：--sp-bg / --sp-bg-elevated / --sp-fg / --sp-fg-muted /
 * --sp-border / --sp-accent / --sp-accent-fg / --sp-card-bg / --sp-card-border /
 * --sp-shadow / --sp-radius / --sp-font / --sp-font-mono（另含 --sp-danger / --sp-warning）。
 */
import { THEME_STORAGE_KEY } from '@shared';
import type { ThemeName } from '@shared';

export const THEME_STYLE_ID = 'sp-core-theme-vars';

const LIGHT_VARS = `
  --sp-bg: #f4f6f9;
  --sp-bg-elevated: #ffffff;
  --sp-fg: #1f2328;
  --sp-fg-muted: #646a73;
  --sp-border: rgba(31, 35, 40, 0.14);
  --sp-accent: #3370ff;
  --sp-accent-fg: #ffffff;
  --sp-card-bg: #ffffff;
  --sp-card-border: rgba(31, 35, 40, 0.12);
  --sp-shadow: 0 8px 30px rgba(15, 23, 42, 0.16);
  --sp-radius: 12px;
  --sp-font: system-ui, -apple-system, 'Segoe UI', 'Noto Sans SC', 'PingFang SC', sans-serif;
  --sp-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace;
  --sp-danger: #d83931;
  --sp-warning: #b26400;
`;

const DARK_VARS = `
  --sp-bg: #17181c;
  --sp-bg-elevated: #22242a;
  --sp-fg: #f2f3f5;
  --sp-fg-muted: #a6a9b0;
  --sp-border: rgba(255, 255, 255, 0.16);
  --sp-accent: #6b93ff;
  --sp-accent-fg: #0b1020;
  --sp-card-bg: #22242a;
  --sp-card-border: rgba(255, 255, 255, 0.16);
  --sp-shadow: 0 8px 30px rgba(0, 0, 0, 0.5);
  --sp-radius: 12px;
  --sp-font: system-ui, -apple-system, 'Segoe UI', 'Noto Sans SC', 'PingFang SC', sans-serif;
  --sp-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace;
  --sp-danger: #ff6b63;
  --sp-warning: #f0a020;
`;

/** 全局主题变量样式。`:root` 默认浅色，`[data-theme='dark']` 覆盖为深色。 */
export const THEME_CSS = `
:root {
  color-scheme: light dark;
${LIGHT_VARS}
}
:root[data-theme='light'] {
  color-scheme: light;
${LIGHT_VARS}
}
:root[data-theme='dark'] {
  color-scheme: dark;
${DARK_VARS}
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme]) {
${DARK_VARS}
  }
}
`;

export interface ThemeControllerOptions {
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  document?: Document;
  matchMedia?: ((query: string) => MediaQueryList | null) | null;
}

export function isThemeName(value: unknown): value is ThemeName {
  return value === 'light' || value === 'dark';
}

/** 尽早注入主题变量样式（幂等），供启动入口在首次渲染前同步调用。 */
export function ensureThemeStyle(documentImpl: Document = document): void {
  if (!documentImpl || !documentImpl.documentElement) return;
  if (documentImpl.getElementById(THEME_STYLE_ID)) return;
  const style = documentImpl.createElement('style');
  style.id = THEME_STYLE_ID;
  style.textContent = THEME_CSS;
  (documentImpl.head ?? documentImpl.documentElement).appendChild(style);
}

/** 读取持久化的主题；没有有效存储值时跟随系统偏好。 */
export function detectInitialTheme(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  matchMedia: ((query: string) => MediaQueryList | null) | null | undefined,
): ThemeName {
  if (storage) {
    try {
      const stored = storage.getItem(THEME_STORAGE_KEY);
      if (isThemeName(stored)) return stored;
    } catch {
      // 存储不可用时忽略，回退到系统偏好。
    }
  }
  if (typeof matchMedia === 'function') {
    try {
      const media = matchMedia('(prefers-color-scheme: dark)');
      if (media?.matches) return 'dark';
    } catch {
      // 环境不支持 matchMedia。
    }
  }
  return 'light';
}

/**
 * 同步应用初始主题（用于启动入口首屏，避免闪烁）：注入变量样式并标记 `data-theme`。
 * 返回最终主题，供 ThemeController 复用。
 */
export function applyInitialTheme(
  documentImpl: Document = document,
  storage: Pick<Storage, 'getItem'> | null = null,
): ThemeName {
  ensureThemeStyle(documentImpl);
  const theme = detectInitialTheme(
    storage,
    typeof globalThis.matchMedia === 'function'
      ? (query: string) => globalThis.matchMedia(query)
      : null,
  );
  documentImpl.documentElement.dataset.theme = theme;
  documentImpl.documentElement.style.colorScheme = theme;
  return theme;
}

export class ThemeController {
  private readonly storage: ThemeControllerOptions['storage'];
  private readonly doc: Document;
  private readonly matchMedia: ThemeControllerOptions['matchMedia'];
  private readonly listeners = new Set<(theme: ThemeName) => void>();
  private current: ThemeName = 'light';
  private initialized = false;

  constructor(options: ThemeControllerOptions = {}) {
    this.storage = options.storage ?? null;
    this.doc = options.document ?? document;
    this.matchMedia =
      options.matchMedia !== undefined
        ? options.matchMedia
        : typeof globalThis.matchMedia === 'function'
          ? (query: string) => globalThis.matchMedia(query)
          : null;
  }

  /** 初始化：读取偏好并应用；可重复调用。 */
  init(): ThemeName {
    if (!this.initialized) {
      this.initialized = true;
      this.current = detectInitialTheme(this.storage, this.matchMedia);
      this.apply(this.current);
    }
    return this.current;
  }

  get(): ThemeName {
    return this.current;
  }

  set(theme: ThemeName): void {
    if (!isThemeName(theme) || theme === this.current) return;
    this.current = theme;
    try {
      this.storage?.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // 持久化失败不影响当前会话。
    }
    this.apply(theme);
    for (const listener of [...this.listeners]) {
      try {
        listener(theme);
      } catch (error) {
        console.error('[startpage] 主题监听器异常', error);
      }
    }
  }

  /** 订阅主题变化，返回退订函数。 */
  onChange(listener: (theme: ThemeName) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** 只改 `data-theme` 与 CSS 变量，不触碰任何插件 DOM。 */
  private apply(theme: ThemeName): void {
    const root = this.doc.documentElement;
    if (!root) return;
    ensureThemeStyle(this.doc);
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
  }
}
