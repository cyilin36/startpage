/**
 * 设置页样式令牌控制器。
 *
 * 把 `style.settings` 权限持有者写入的令牌以内联 CSS 自定义属性形式作用到设置页
 * 外壳根节点 `[data-sp-root]`：
 * - 只影响设置页外壳（光 DOM），不污染插件 Shadow DOM，也不改写 `:root` 全局；
 * - 写权由 `ConflictReport.settingsStyleWriteLockHolder` 决定，非持有者写入被拒绝；
 * - 持有者变更或插件卸载时清除全部令牌，恢复主题默认外观；
 * - 令牌为受控白名单，值经 `normalizeSettingsTokens` 校验，避免任意 CSS 注入。
 */
import { SETTINGS_TOKEN_NAMES, normalizeSettingsTokens } from '@shared';
import type { SettingsStyleResult } from '@shared';

/** 设置页外壳根节点选择器；核心在 `mountSystemLayer` 中设置该属性。 */
export const SETTINGS_STYLE_ROOT_SELECTOR = '[data-sp-root]';

export interface SettingsStyleControllerOptions {
  /** 覆盖 document，便于测试。 */
  document?: Document;
}

export class SettingsStyleController {
  private readonly doc: Document;
  private holder: string | null = null;
  private tokens: Record<string, string> = {};

  constructor(options: SettingsStyleControllerOptions = {}) {
    this.doc = options.document ?? document;
  }

  /** 当前写权持有者。 */
  getHolder(): string | null {
    return this.holder;
  }

  /** 当前已应用的令牌快照。 */
  getTokens(): Readonly<Record<string, string>> {
    return { ...this.tokens };
  }

  /** 同步写权持有者；持有者变化时清除旧令牌，避免残留污染。 */
  syncHolder(holder: string | null): void {
    if (holder === this.holder) return;
    this.holder = holder;
    if (Object.keys(this.tokens).length > 0) {
      this.tokens = {};
      this.apply();
    }
  }

  /** 写入令牌；仅当前写权持有者可用，整体覆盖该插件的令牌集合。 */
  set(pluginId: string, raw: unknown): SettingsStyleResult {
    if (this.holder !== pluginId) {
      return { ok: false, reason: 'no-write-lock' };
    }
    const normalized = normalizeSettingsTokens(raw);
    if (!normalized.ok) {
      return { ok: false, reason: 'invalid-token', message: normalized.errors.join('；') };
    }
    this.tokens = normalized.tokens;
    this.apply();
    return { ok: true };
  }

  /** 清除某插件的令牌；非持有者调用无效果。 */
  clear(pluginId: string): void {
    if (this.holder !== pluginId) return;
    if (Object.keys(this.tokens).length === 0) return;
    this.tokens = {};
    this.apply();
  }

  /** 无条件清除全部令牌（例如销毁）。 */
  reset(): void {
    this.tokens = {};
    this.apply();
  }

  private root(): HTMLElement | null {
    if (!this.doc) return null;
    return this.doc.querySelector<HTMLElement>(SETTINGS_STYLE_ROOT_SELECTOR);
  }

  private apply(): void {
    const root = this.root();
    if (!root) return;
    for (const name of SETTINGS_TOKEN_NAMES) root.style.removeProperty(name);
    for (const [name, value] of Object.entries(this.tokens)) {
      root.style.setProperty(name, value);
    }
  }
}
