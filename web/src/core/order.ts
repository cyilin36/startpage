/**
 * 插件有序列表的重排工具（纯函数）。
 *
 * 列表顺序即叠放顺序：序号越小越靠前（层级越低），越大越靠后（层级越高）。
 * 基础层插件（`BASE_LAYER_PLUGIN_IDS`）固定位于列表最底层，扩展插件只能叠放
 * 在其上：基础层内部可调整相对顺序，但任何插件都不能跨越基础层边界。
 */
import { BASE_LAYER_PLUGIN_IDS, isBaseLayerPlugin } from '@shared';
import type { PluginEntry } from '@shared';

/** 该 ID 是否为固定底层的基础层插件。 */
export function isBaseLayer(id: string): boolean {
  return isBaseLayerPlugin(id);
}

/** 基础层插件按固定顺序（背景→搜索→导航）排在扩展插件之前；扩展插件保持原有相对顺序。 */
export function ensureBaseLayerFirst(ids: readonly string[]): string[] {
  const present = new Set(ids);
  const base = BASE_LAYER_PLUGIN_IDS.filter((id) => present.has(id));
  const rest = ids.filter((id) => !isBaseLayer(id));
  return [...base, ...rest];
}

/** 把 `id` 在列表中移动 `delta` 位；越界、未知 ID 或跨越基础层边界时返回原列表副本。 */
export function moveInOrder(ids: readonly string[], id: string, delta: -1 | 1): string[] {
  const index = ids.indexOf(id);
  if (index < 0) return [...ids];
  const target = index + delta;
  if (target < 0 || target >= ids.length) return [...ids];
  // 不允许基础层与扩展插件互换位置。
  if (isBaseLayer(id) !== isBaseLayer(ids[target])) return [...ids];
  const next = [...ids];
  next[index] = ids[target];
  next[target] = id;
  return next;
}

/**
 * 归一化目标顺序：只接受已有 ID，去重；目标顺序未覆盖的插件按原顺序追加，
 * 最后把基础层插件固定回列表最底层。
 */
export function normalizeOrder(ids: readonly string[], existingIds: readonly string[]): string[] {
  const existing = new Set(existingIds);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of ids) {
    if (!existing.has(id) || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  for (const id of existingIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return ensureBaseLayerFirst(result);
}

/** 按目标顺序重排插件条目，未列出的插件追加在末尾。 */
export function reorderPlugins(
  plugins: readonly PluginEntry[],
  ids: readonly string[],
): PluginEntry[] {
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  return normalizeOrder(ids, plugins.map((plugin) => plugin.id)).map(
    (id) => byId.get(id) as PluginEntry,
  );
}

/** 在插件列表上执行上移 / 下移。 */
export function movePlugin(
  plugins: readonly PluginEntry[],
  pluginId: string,
  delta: -1 | 1,
): PluginEntry[] {
  return reorderPlugins(plugins, moveInOrder(plugins.map((plugin) => plugin.id), pluginId, delta));
}

/**
 * 是否可向指定方向移动：越界或跨越基础层边界时为 false。
 * 供系统层界面决定按钮禁用态，与 `movePlugin` 的规则保持一致。
 */
export function canMovePlugin(
  plugins: readonly PluginEntry[],
  pluginId: string,
  delta: -1 | 1,
): boolean {
  const ids = plugins.map((plugin) => plugin.id);
  const index = ids.indexOf(pluginId);
  if (index < 0) return false;
  const target = index + delta;
  if (target < 0 || target >= ids.length) return false;
  return isBaseLayer(pluginId) === isBaseLayer(ids[target]);
}
