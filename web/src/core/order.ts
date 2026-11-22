/**
 * 插件有序列表的重排工具（纯函数）。
 *
 * 列表顺序即叠放顺序：序号越小越靠前（层级越低），越大越靠后（层级越高）。
 */
import type { PluginEntry } from '@shared';

/** 把 `id` 在列表中移动 `delta` 位；越界或未知 ID 返回原列表副本。 */
export function moveInOrder(ids: readonly string[], id: string, delta: -1 | 1): string[] {
  const index = ids.indexOf(id);
  if (index < 0) return [...ids];
  const target = index + delta;
  if (target < 0 || target >= ids.length) return [...ids];
  const next = [...ids];
  next[index] = ids[target];
  next[target] = id;
  return next;
}

/**
 * 归一化目标顺序：只接受已有 ID，去重；目标顺序未覆盖的插件按原顺序追加。
 * 保证服务端持久化的列表不会丢插件。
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
  return result;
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
