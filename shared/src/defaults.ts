/**
 * 默认配置与状态归一化。
 *
 * 服务端首次启动、恢复默认主界面、导入容错均使用本模块，
 * 保证前后端对同一份配置的理解一致。
 *
 * 排序唯一来源为 `settings.pluginOrder`：`plugins` 数组只是成员登记，
 * 归一化后其顺序始终由基础层固定顺序 + `pluginOrder` 推导，避免双重真相。
 */
import { BASE_LAYER_PLUGIN_IDS, BUILTIN_PLUGINS, isBaseLayerPlugin } from './constants';
import { normalizeManifest } from './manifest';
import { normalizePluginInfo, normalizePluginOrigin } from './repository';
import { createDefaultNav, isPlainObject, normalizeNavData } from './nav';
import { migrateLegacySearchConfig } from './search';
import {
  CONFIG_SCHEMA_VERSION,
  DATA_SETTINGS_PERMISSION,
  NAV_SCHEMA_VERSION,
  SETTINGS_SCHEMA_VERSION,
} from './types';
import type {
  PluginConfig,
  PluginEntry,
  PluginSettingsEntry,
  ServerState,
  SettingsData,
} from './types';

/** 默认有序插件列表：背景、搜索、导航和登录页，固定在最底层且开箱即用。 */
export function createDefaultPlugins(): PluginEntry[] {
  return BASE_LAYER_PLUGIN_IDS.map((id) => {
    const plugin = BUILTIN_PLUGINS.find((item) => item.id === id);
    if (!plugin) throw new Error(`缺少内置插件定义：${id}`);
    return {
      id: plugin.id,
      enabled: true,
      source: 'builtin',
      entry: plugin.entry,
    } satisfies PluginEntry;
  });
}

/** 空设置数据。 */
export function createDefaultSettings(): SettingsData {
  return { version: SETTINGS_SCHEMA_VERSION, pluginOrder: [], pluginSettings: {} };
}

/**
 * 强制基础层不变式：基础层插件始终存在并按固定顺序位于列表最底层，不可卸载；
 * 首次补齐时默认启用，已存在时尊重用户设置的启用/禁用状态（安全模式仍可强制拉起）。
 * 扩展插件保持原有相对顺序排在其后。
 */
export function ensureBaseLayerPlugins(plugins: readonly PluginEntry[]): PluginEntry[] {
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const base = BASE_LAYER_PLUGIN_IDS.map((id) => {
    const existing = byId.get(id);
    const descriptor = BUILTIN_PLUGINS.find((item) => item.id === id);
    if (!descriptor) throw new Error(`缺少内置插件定义：${id}`);
    const entry: PluginEntry = {
      id,
      enabled: existing ? existing.enabled : true,
      source: 'builtin',
      entry: descriptor.entry,
    };
    if (existing?.manifest) entry.manifest = existing.manifest;
    if (existing?.info) entry.info = existing.info;
    if (existing?.origin) entry.origin = existing.origin;
    return entry;
  });
  const extras = plugins.filter((plugin) => !isBaseLayerPlugin(plugin.id));
  return [...base, ...extras];
}

/** 从插件列表推导扩展插件顺序（基础层不参与）。 */
export function derivePluginOrder(plugins: readonly PluginEntry[]): string[] {
  return plugins.filter((plugin) => !isBaseLayerPlugin(plugin.id)).map((plugin) => plugin.id);
}

/**
 * 按 `pluginOrder` 重排插件：基础层固定在前，扩展插件按 `order` 排列，
 * 未在 `order` 中出现的扩展插件按原顺序追加到末尾，保证不丢失。
 */
export function applyPluginOrder(
  plugins: readonly PluginEntry[],
  order: readonly string[],
): PluginEntry[] {
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const base = BASE_LAYER_PLUGIN_IDS.map((id) => byId.get(id)).filter(
    (entry): entry is PluginEntry => Boolean(entry),
  );
  const extras = plugins.filter((plugin) => !isBaseLayerPlugin(plugin.id));
  const extraById = new Map(extras.map((plugin) => [plugin.id, plugin]));
  const ordered: PluginEntry[] = [];
  const used = new Set<string>();
  for (const id of order) {
    const entry = extraById.get(id);
    if (entry && !used.has(id)) {
      ordered.push(entry);
      used.add(id);
    }
  }
  for (const entry of extras) {
    if (!used.has(entry.id)) ordered.push(entry);
  }
  return [...base, ...ordered];
}

export function createDefaultState(version: string): ServerState {
  const plugins = createDefaultPlugins();
  return {
    meta: {
      schemaVersion: NAV_SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      version,
    },
    plugins,
    settings: normalizeSettingsData(undefined, undefined, plugins),
    nav: createDefaultNav(),
  };
}

/** 归一化插件列表：去重、补默认值、校验清单快照。 */
export function normalizePlugins(raw: unknown): PluginEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const plugins: PluginEntry[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const enabled = item.enabled === true;
    const source = typeof item.source === 'string' && item.source.trim() ? item.source.trim() : 'builtin';
    const builtin = BUILTIN_PLUGINS.find((plugin) => plugin.id === id);
    const entry =
      typeof item.entry === 'string' && item.entry.trim()
        ? item.entry.trim()
        : builtin?.entry;
    const backend = typeof item.backend === 'string' && item.backend.trim() ? item.backend.trim() : undefined;
    const manifest = normalizeManifest(item.manifest);
    const info = normalizePluginInfo(item.info, id);
    const origin = normalizePluginOrigin(item.origin);
    plugins.push({
      id,
      enabled,
      source,
      ...(entry ? { entry } : {}),
      ...(backend ? { backend } : {}),
      ...(manifest ? { manifest } : {}),
      ...(info ? { info } : {}),
      ...(origin ? { origin } : {}),
    });
  }
  return plugins;
}

/** 归一化插件私有配置映射。 */
export function normalizePluginConfigs(raw: unknown): Record<string, PluginConfig> {
  if (!isPlainObject(raw)) return {};
  const result: Record<string, PluginConfig> = {};
  for (const [id, config] of Object.entries(raw)) {
    if (!isPlainObject(config)) continue;
    result[id] = { ...config };
  }
  return result;
}

/** 归一化单个插件设置项；值为裸配置对象时按 `enabled: true` 兼容处理。 */
function normalizePluginSettingsEntry(raw: unknown): PluginSettingsEntry | null {
  if (!isPlainObject(raw)) return null;
  if ('enabled' in raw || 'data' in raw) {
    const enabled = raw.enabled !== false;
    const data = isPlainObject(raw.data) ? { ...raw.data } : {};
    return { enabled, data };
  }
  // 兼容旧版直接存配置对象的形式。
  return { enabled: true, data: { ...raw } };
}

/**
 * 归一化设置数据。
 *
 * - 优先读取 `rawSettings`；缺失时从旧版 `legacyPluginConfigs` 迁移（enabled 默认 true）。
 * - `pluginOrder` 统一收敛为"现存扩展插件"的排列：保留已知顺序、丢弃未知 id、
 *   补齐缺失的扩展插件，杜绝排序漂移。
 * - 为所有现存插件补齐设置项（缺省 enabled=true、data={}），便于统一管理。
 */
export function normalizeSettingsData(
  rawSettings: unknown,
  legacyPluginConfigs: unknown,
  plugins: readonly PluginEntry[],
): SettingsData {
  const settings = createDefaultSettings();

  if (isPlainObject(rawSettings)) {
    if (typeof rawSettings.version === 'number') settings.version = rawSettings.version;
    if (Array.isArray(rawSettings.pluginOrder)) {
      const seen = new Set<string>();
      for (const value of rawSettings.pluginOrder) {
        if (typeof value !== 'string') continue;
        const id = value.trim();
        if (!id || seen.has(id) || isBaseLayerPlugin(id)) continue;
        seen.add(id);
        settings.pluginOrder.push(id);
      }
    }
    if (isPlainObject(rawSettings.pluginSettings)) {
      for (const [id, value] of Object.entries(rawSettings.pluginSettings)) {
        const entry = normalizePluginSettingsEntry(value);
        if (entry) settings.pluginSettings[id] = entry;
      }
    }
  } else if (isPlainObject(legacyPluginConfigs)) {
    for (const [id, config] of Object.entries(normalizePluginConfigs(legacyPluginConfigs))) {
      settings.pluginSettings[id] = { enabled: true, data: config };
    }
  }

  // 保留孤立插件（不在当前插件列表）的设置项与排序 id：供设置页提示并手动删除，
  // 也便于插件重新安装后恢复。生效与否由 exists/enabled 另行判定。
  const extras = derivePluginOrder(plugins);
  const ordered: string[] = [];
  const seenOrder = new Set<string>();
  for (const id of settings.pluginOrder) {
    if (isBaseLayerPlugin(id) || seenOrder.has(id)) continue;
    ordered.push(id);
    seenOrder.add(id);
  }
  for (const id of extras) {
    if (!seenOrder.has(id)) {
      ordered.push(id);
      seenOrder.add(id);
    }
  }
  settings.pluginOrder = ordered;

  // 设置项只为「有设置」的插件建立：带后端入口、声明设置契约、挂载 data.settings 权限，
  // 或内置基础层插件（其契约在运行时清单中，服务端持久化时可能尚无 manifest）。
  // 其余插件不生成空设置项，也不在设置页占位；已有数据始终保留。
  for (const plugin of plugins) {
    const stored = settings.pluginSettings[plugin.id];
    const hasData = Boolean(stored) && Object.keys(stored.data).length > 0;
    const declaresSettings =
      isBaseLayerPlugin(plugin.id) ||
      Boolean(plugin.backend) ||
      Boolean(plugin.manifest?.settings) ||
      Boolean(plugin.manifest?.permissions?.includes(DATA_SETTINGS_PERMISSION));
    if (!hasData && !declaresSettings) {
      if (stored) delete settings.pluginSettings[plugin.id];
      continue;
    }
    if (!stored) settings.pluginSettings[plugin.id] = { enabled: true, data: {} };
  }

  // 迁移在读取设置时完成，不依赖搜索插件是否挂载或启用。
  const searchEntry = settings.pluginSettings['builtin-search'];
  if (searchEntry && isPlainObject(searchEntry.data.search)) {
    searchEntry.data = {
      ...searchEntry.data,
      search: migrateLegacySearchConfig(searchEntry.data.search),
    };
  }

  return settings;
}

/** 归一化完整服务端状态，用于读取损坏或外部来源的配置。 */
export function normalizeServerState(raw: unknown, version: string): ServerState {
  const fallback = createDefaultState(version);
  if (!isPlainObject(raw)) return fallback;
  const pluginsBase = ensureBaseLayerPlugins(normalizePlugins(raw.plugins));
  const settings = normalizeSettingsData(raw.settings, raw.pluginConfigs, pluginsBase);
  const meta = isPlainObject(raw.meta) ? raw.meta : {};
  return {
    meta: {
      schemaVersion:
        typeof meta.schemaVersion === 'number' ? meta.schemaVersion : CONFIG_SCHEMA_VERSION,
      updatedAt:
        typeof meta.updatedAt === 'string' && meta.updatedAt
          ? meta.updatedAt
          : fallback.meta.updatedAt,
      version: typeof meta.version === 'string' && meta.version ? meta.version : version,
    },
    plugins: applyPluginOrder(pluginsBase, settings.pluginOrder),
    settings,
    nav: normalizeNavData(raw.nav),
  };
}
