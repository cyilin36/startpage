/**
 * 设置包与导航包的构造与校验。
 *
 * 导出拆分为两个独立文件：
 * - 设置包（`kind: 'settings'`）：仅含 `pluginOrder` 与 `pluginSettings`，不含密码。
 * - 导航包（`kind: 'nav'`）：仅含 `data.nav`。
 */
import { isPlainObject, normalizeNavData, validateNavData } from './nav';
import { normalizePluginConfigs } from './defaults';
import { SETTINGS_SCHEMA_VERSION } from './types';
import type {
  NavPackage,
  PluginSettingsEntry,
  ServerState,
  SettingsPackage,
} from './types';

function cloneSettings(settings: ServerState['settings']): SettingsPackage['data']['settings'] {
  const pluginSettings: Record<string, PluginSettingsEntry> = {};
  for (const [id, entry] of Object.entries(settings.pluginSettings)) {
    pluginSettings[id] = { enabled: entry.enabled, data: { ...entry.data } };
  }
  return {
    pluginOrder: [...settings.pluginOrder],
    pluginSettings,
  };
}

/** 由当前状态构造设置包（不含密码与鉴权信息）。 */
export function buildSettingsPackage(state: ServerState, now = new Date()): SettingsPackage {
  return {
    kind: 'settings',
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    data: { settings: cloneSettings(state.settings) },
  };
}

/** 由当前状态构造导航包。 */
export function buildNavPackage(state: ServerState, now = new Date()): NavPackage {
  return {
    kind: 'nav',
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    data: { nav: JSON.parse(JSON.stringify(state.nav)) as ServerState['nav'] },
  };
}

export type SettingsPackageValidation =
  | { ok: true; value: SettingsPackage; warnings: string[] }
  | { ok: false; errors: string[] };

export type NavPackageValidation =
  | { ok: true; value: NavPackage; warnings: string[] }
  | { ok: false; errors: string[] };

function normalizeEntry(raw: unknown): PluginSettingsEntry | null {
  if (!isPlainObject(raw)) return null;
  if ('enabled' in raw || 'data' in raw) {
    return {
      enabled: raw.enabled !== false,
      data: isPlainObject(raw.data) ? { ...raw.data } : {},
    };
  }
  return { enabled: true, data: { ...raw } };
}

/** 校验设置包。结构非法返回 errors，可修复问题进入 warnings。 */
export function validateSettingsPackage(raw: unknown): SettingsPackageValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isPlainObject(raw)) return { ok: false, errors: ['设置包必须是 JSON 对象'] };
  if (raw.kind !== undefined && raw.kind !== 'settings') {
    errors.push('设置包的 kind 必须为 settings');
  }
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== SETTINGS_SCHEMA_VERSION) {
    warnings.push(
      `设置包结构版本为 ${String(raw.schemaVersion)}，当前为 ${SETTINGS_SCHEMA_VERSION}，将尽力兼容`,
    );
  }
  const data = raw.data;
  if (!isPlainObject(data)) return { ok: false, errors: ['data 必须是对象'] };
  const settings = (data as Record<string, unknown>).settings;
  if (!isPlainObject(settings)) return { ok: false, errors: ['data.settings 必须是对象'] };

  const pluginOrder: string[] = [];
  if (settings.pluginOrder !== undefined) {
    if (!Array.isArray(settings.pluginOrder)) {
      warnings.push('pluginOrder 不是数组，已忽略');
    } else {
      const seen = new Set<string>();
      for (const value of settings.pluginOrder) {
        if (typeof value !== 'string') continue;
        const id = value.trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        pluginOrder.push(id);
      }
    }
  }

  const pluginSettings: Record<string, PluginSettingsEntry> = {};
  if (settings.pluginSettings !== undefined) {
    if (!isPlainObject(settings.pluginSettings)) {
      warnings.push('pluginSettings 不是对象，已忽略');
    } else {
      for (const [id, value] of Object.entries(settings.pluginSettings)) {
        const entry = normalizeEntry(value);
        if (entry) pluginSettings[id] = entry;
        else warnings.push(`pluginSettings.${id} 结构非法，已忽略`);
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    warnings,
    value: {
      kind: 'settings',
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      exportedAt:
        typeof raw.exportedAt === 'string' && raw.exportedAt
          ? raw.exportedAt
          : new Date().toISOString(),
      data: { settings: { pluginOrder, pluginSettings } },
    },
  };
}

/** 校验导航包。 */
export function validateNavPackage(raw: unknown): NavPackageValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isPlainObject(raw)) return { ok: false, errors: ['导航包必须是 JSON 对象'] };
  if (raw.kind !== undefined && raw.kind !== 'nav') {
    errors.push('导航包的 kind 必须为 nav');
  }
  const data = raw.data;
  if (!isPlainObject(data)) return { ok: false, errors: ['data 必须是对象'] };
  const nav = (data as Record<string, unknown>).nav;
  if (!isPlainObject(nav)) return { ok: false, errors: ['data.nav 必须是对象'] };
  const check = validateNavData(nav);
  if (!check.ok) warnings.push(...check.errors.map((error) => `data.nav 已修复：${error}`));
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    warnings,
    value: {
      kind: 'nav',
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      exportedAt:
        typeof raw.exportedAt === 'string' && raw.exportedAt
          ? raw.exportedAt
          : new Date().toISOString(),
      data: { nav: normalizeNavData(nav) },
    },
  };
}

/** 仅用于旧版合并包：从包中提取插件配置映射。 */
export function extractPluginConfigs(raw: unknown): Record<string, Record<string, unknown>> {
  if (!isPlainObject(raw)) return {};
  return normalizePluginConfigs((raw as Record<string, unknown>).pluginConfigs);
}
