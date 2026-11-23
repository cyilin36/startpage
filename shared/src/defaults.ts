/**
 * 默认配置与状态归一化。
 *
 * 服务端首次启动、恢复默认主界面、导入容错均使用本模块，
 * 保证前后端对同一份配置的理解一致。
 */
import { BASE_LAYER_PLUGIN_IDS, BUILTIN_PLUGINS, isBaseLayerPlugin } from './constants';
import { normalizeManifest } from './manifest';
import { createDefaultNav, isPlainObject, normalizeNavData } from './nav';
import { CONFIG_SCHEMA_VERSION, NAV_SCHEMA_VERSION } from './types';
import type { PluginConfig, PluginEntry, ServerState } from './types';

/** 默认有序插件列表：背景、搜索、导航三个基础层插件，固定在最底层且开箱即用。 */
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

/**
 * 强制基础层不变式：三个基础层插件始终存在、启用，并按固定顺序位于列表最底层；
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
      enabled: true,
      source: 'builtin',
      entry: existing?.entry ?? descriptor.entry,
    };
    if (existing?.manifest) entry.manifest = existing.manifest;
    return entry;
  });
  const extras = plugins.filter((plugin) => !isBaseLayerPlugin(plugin.id));
  return [...base, ...extras];
}

export function createDefaultState(version: string): ServerState {
  return {
    meta: {
      schemaVersion: NAV_SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      version,
    },
    plugins: createDefaultPlugins(),
    pluginConfigs: {},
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
    const manifest = normalizeManifest(item.manifest);
    plugins.push({
      id,
      enabled,
      source,
      ...(entry ? { entry } : {}),
      ...(manifest ? { manifest } : {}),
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

/** 归一化完整服务端状态，用于读取损坏或外部来源的配置。 */
export function normalizeServerState(raw: unknown, version: string): ServerState {
  const fallback = createDefaultState(version);
  if (!isPlainObject(raw)) return fallback;
  const plugins = normalizePlugins(raw.plugins);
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
    plugins: ensureBaseLayerPlugins(plugins),
    pluginConfigs: normalizePluginConfigs(raw.pluginConfigs),
    nav: normalizeNavData(raw.nav),
  };
}
