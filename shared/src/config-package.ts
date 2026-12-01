/**
 * 全局配置包（导入 / 导出）构造与校验。
 */
import { normalizeManifest } from './manifest';
import { normalizePluginInfo, normalizePluginOrigin } from './repository';
import { isPlainObject, normalizeNavData, validateNavData } from './nav';
import { BUILTIN_PLUGINS } from './constants';
import { CONFIG_SCHEMA_VERSION } from './types';
import type {
  GlobalConfigPackage,
  NavData,
  PluginConfig,
  PluginEntry,
  ServerState,
} from './types';

/** 由当前服务端状态构造标准导出包。 */
export function buildConfigPackage(state: ServerState, now = new Date()): GlobalConfigPackage {
  return {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    plugins: state.plugins.map((plugin) => ({
      id: plugin.id,
      enabled: plugin.enabled,
      source: plugin.source,
      ...(plugin.entry ? { entry: plugin.entry } : {}),
      ...(plugin.backend ? { backend: plugin.backend } : {}),
      ...(plugin.manifest ? { manifest: plugin.manifest } : {}),
      ...(plugin.info ? { info: plugin.info } : {}),
      ...(plugin.origin ? { origin: plugin.origin } : {}),
    })),
    pluginConfigs: Object.fromEntries(
      Object.entries(state.settings.pluginSettings).map(([id, entry]) => [
        id,
        { ...entry.data },
      ]),
    ),
    disabledPluginSettings: Object.entries(state.settings.pluginSettings)
      .filter(([, entry]) => !entry.enabled)
      .map(([id]) => id),
    data: {
      nav: JSON.parse(JSON.stringify(state.nav)) as NavData,
    },
  };
}

export type ConfigPackageValidation =
  | { ok: true; value: GlobalConfigPackage; warnings: string[] }
  | { ok: false; errors: string[] };

function normalizePluginEntries(raw: unknown, errors: string[], warnings: string[]): PluginEntry[] {
  if (!Array.isArray(raw)) {
    errors.push('plugins 必须是数组');
    return [];
  }
  const seen = new Set<string>();
  const plugins: PluginEntry[] = [];
  raw.forEach((item, index) => {
    if (!isPlainObject(item)) {
      warnings.push(`plugins[${index}] 不是对象，已忽略`);
      return;
    }
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id) {
      warnings.push(`plugins[${index}] 缺少 id，已忽略`);
      return;
    }
    if (seen.has(id)) {
      warnings.push(`插件 ${id} 重复，已忽略后一项`);
      return;
    }
    seen.add(id);
    const builtin = BUILTIN_PLUGINS.find((plugin) => plugin.id === id);
    const source =
      typeof item.source === 'string' && item.source.trim() ? item.source.trim() : builtin ? 'builtin' : '';
    if (!source) {
      warnings.push(`插件 ${id} 缺少来源，导入后需手动指定`);
    }
    const entry = typeof item.entry === 'string' && item.entry.trim() ? item.entry.trim() : builtin?.entry;
    const backend = typeof item.backend === 'string' && item.backend.trim() ? item.backend.trim() : undefined;
    const manifest = normalizeManifest(item.manifest);
    const info = normalizePluginInfo(item.info, id);
    const origin = normalizePluginOrigin(item.origin);
    plugins.push({
      id,
      enabled: item.enabled === true,
      source: source || 'builtin',
      ...(entry ? { entry } : {}),
      ...(backend ? { backend } : {}),
      ...(manifest ? { manifest } : {}),
      ...(info ? { info } : {}),
      ...(origin ? { origin } : {}),
    });
  });
  return plugins;
}

function normalizePluginConfigs(raw: unknown, warnings: string[]): Record<string, PluginConfig> {
  if (raw === undefined) return {};
  if (!isPlainObject(raw)) {
    warnings.push('pluginConfigs 不是对象，已忽略');
    return {};
  }
  const configs: Record<string, PluginConfig> = {};
  for (const [id, config] of Object.entries(raw)) {
    if (!isPlainObject(config)) {
      warnings.push(`pluginConfigs.${id} 不是对象，已忽略`);
      continue;
    }
    configs[id] = { ...config };
  }
  return configs;
}

/** 校验导入包。结构错误返回 errors；可修复问题进入 warnings。 */
export function validateConfigPackage(raw: unknown): ConfigPackageValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isPlainObject(raw)) return { ok: false, errors: ['配置包必须是 JSON 对象'] };

  if (raw.schemaVersion !== undefined && raw.schemaVersion !== CONFIG_SCHEMA_VERSION) {
    warnings.push(
      `配置包结构版本为 ${String(raw.schemaVersion)}，当前支持 ${CONFIG_SCHEMA_VERSION}，将尽力兼容`,
    );
  }
  if (raw.exportedAt !== undefined && typeof raw.exportedAt !== 'string') {
    warnings.push('exportedAt 格式异常，已忽略');
  }

  const plugins = normalizePluginEntries(raw.plugins, errors, warnings);
  const pluginConfigs = normalizePluginConfigs(raw.pluginConfigs, warnings);
  let disabledPluginSettings: string[] = [];
  if (raw.disabledPluginSettings !== undefined) {
    if (!Array.isArray(raw.disabledPluginSettings) || !raw.disabledPluginSettings.every(id => typeof id === 'string')) {
      errors.push('disabledPluginSettings 必须是字符串数组');
    } else {
      disabledPluginSettings = [...raw.disabledPluginSettings];
    }
  }

  const data = raw.data;
  if (!isPlainObject(data)) {
    errors.push('data 必须是对象');
  } else {
    const navInput = data.nav;
    const navCheck = validateNavData(navInput);
    if (!navCheck.ok) {
      // 导入时对导航数据宽容：结构合法即归一化，明显损坏才报错。
      if (isPlainObject(navInput)) {
        warnings.push(...navCheck.errors.map((error) => `data.nav 已修复：${error}`));
      } else {
        errors.push('data.nav 缺失或类型错误');
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const navSource = isPlainObject(data) ? (data as Record<string, unknown>).nav : undefined;
  const nav = normalizeNavData(navSource);
  return {
    ok: true,
    warnings,
    value: {
      schemaVersion: CONFIG_SCHEMA_VERSION,
      exportedAt:
        typeof raw.exportedAt === 'string' && raw.exportedAt ? raw.exportedAt : new Date().toISOString(),
      plugins,
      pluginConfigs,
      disabledPluginSettings,
      data: { nav },
    },
  };
}

/** 仅导入导航数据时使用的提取函数。 */
export function extractNavFromPackage(pkg: GlobalConfigPackage): NavData {
  return normalizeNavData(pkg.data?.nav);
}
