/**
 * 设置页样式令牌控制器。
 *
 * 把所有已启用且声明 `style.settings` 权限的插件写入的 `--sp-settings-*` 令牌，
 * 按插件列表顺序叠加应用到设置页外壳根节点 `[data-sp-root]`（靠后插件覆盖同名令牌）：
 * - 只影响设置页外壳（光 DOM），不污染插件 Shadow DOM，也不改写 `:root` 全局；
 * - 插件禁用/卸载时自动清除其贡献的令牌，恢复主题默认外观。
 */
import { normalizeSettingsTokens } from '@shared';
import type { SettingsStyleResult } from '@shared';

/** 设置页外壳根节点选择器；核心在 `mountSystemLayer` 中设置该属性。 */
export const SETTINGS_STYLE_ROOT_SELECTOR = '[data-sp-root]';

export interface SettingsStyleControllerOptions {
  /** 覆盖 document，便于测试。 */
  document?: Document;
}

export class SettingsStyleController {
  private readonly doc: Document;
  private mounters: string[] = [];
  private readonly tokensByPlugin = new Map<string, Record<string, string>>();
  private appliedNames = new Set<string>();

  constructor(options: SettingsStyleControllerOptions = {}) {
    this.doc = options.document ?? document;
  }

  /** 兼容接口：返回排序最靠后的已挂载插件 ID。 */
  getHolder(): string | null {
    return this.mounters.length > 0 ? this.mounters[this.mounters.length - 1] ?? null : null;
  }

  /** 当前合并后生效的令牌快照。 */
  getTokens(): Readonly<Record<string, string>> {
    const merged: Record<string, string> = {};
    for (const id of this.mounters) {
      const tokens = this.tokensByPlugin.get(id);
      if (tokens) Object.assign(merged, tokens);
    }
    return merged;
  }

  /** 同步允许写入样式的插件顺序；已移除/禁用的插件令牌会自动清理。 */
  syncMounters(mounters: readonly string[]): void {
    const next = [...mounters];
    const allowed = new Set(next);
    let changed =
      next.length !== this.mounters.length || next.some((id, index) => id !== this.mounters[index]);
    for (const id of [...this.tokensByPlugin.keys()]) {
      if (!allowed.has(id)) {
        this.tokensByPlugin.delete(id);
        changed = true;
      }
    }
    this.mounters = next;
    if (changed) this.apply();
  }

  /** 兼容旧调用：等价于仅允许单个插件。 */
  syncHolder(holder: string | null): void {
    this.syncMounters(holder ? [holder] : []);
  }

  /** 写入令牌：任意声明 `style.settings` 的启用插件均可写入，按插件顺序叠加生效。 */
  set(pluginId: string, raw: unknown): SettingsStyleResult {
    if (!this.mounters.includes(pluginId)) {
      return { ok: false, reason: 'no-permission', message: '未声明 style.settings 权限' };
    }
    const normalized = normalizeSettingsTokens(raw);
    if (!normalized.ok) {
      return { ok: false, reason: 'invalid-token', message: normalized.errors.join('；') };
    }
    this.tokensByPlugin.set(pluginId, normalized.tokens);
    this.apply();
    return { ok: true };
  }

  /** 清除某插件的令牌。 */
  clear(pluginId: string): void {
    if (!this.tokensByPlugin.delete(pluginId)) return;
    this.apply();
  }

  /** 无条件清除全部令牌（例如销毁）。 */
  reset(): void {
    this.tokensByPlugin.clear();
    this.apply();
  }

  private root(): HTMLElement | null {
    if (!this.doc) return null;
    return this.doc.querySelector<HTMLElement>(SETTINGS_STYLE_ROOT_SELECTOR);
  }

  private apply(): void {
    const root = this.root();
    if (!root) return;
    const merged = this.getTokens();
    for (const name of this.appliedNames) {
      if (!(name in merged)) root.style.removeProperty(name);
    }
    const nextApplied = new Set<string>();
    for (const [name, value] of Object.entries(merged)) {
      root.style.setProperty(name, value);
      nextApplied.add(name);
    }
    this.appliedNames = nextApplied;
  }
}
