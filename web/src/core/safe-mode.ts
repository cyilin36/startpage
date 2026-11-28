/**
 * 安全模式判定（纯函数）。
 *
 * 安全模式仅加载系统层与内置基础层插件；不改变服务端持久化的插件列表与配置。
 * 开启来源有两个：`localStorage` 中的持久标记，以及本次访问的 `?safe=1`。
 */
import { DEFAULT_ENABLED_PLUGIN_IDS, SAFE_MODE_STORAGE_KEY } from '@shared';
import type { PluginEntry } from '@shared';

/** 安全模式下允许加载的插件 ID：内置基础层插件。 */
export const SAFE_MODE_PLUGIN_IDS: readonly string[] = DEFAULT_ENABLED_PLUGIN_IDS;

/** 该插件是否允许在安全模式下加载。 */
export function isSafeModePlugin(pluginId: string): boolean {
  return SAFE_MODE_PLUGIN_IDS.includes(pluginId);
}

/** 读取持久标记；存储不可用时按未开启处理。 */
export function readSafeModeStorage(storage: Pick<Storage, 'getItem'> | null): boolean {
  if (!storage) return false;
  try {
    const value = storage.getItem(SAFE_MODE_STORAGE_KEY);
    return value === '1' || value === 'true';
  } catch {
    return false;
  }
}

/** 解析查询串中的 `?safe=1`（也接受 `true`）。 */
export function readSafeModeQuery(search: string): boolean {
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const value = params.get('safe');
    return value === '1' || value === 'true';
  } catch {
    return false;
  }
}

/** 汇总安全模式状态：持久标记或本次访问的查询参数任一为真即开启。 */
export function resolveSafeMode(
  storage: Pick<Storage, 'getItem'> | null,
  search: string,
): boolean {
  return readSafeModeStorage(storage) || readSafeModeQuery(search);
}

/** 计算本次应当装载的插件（启用，且安全模式下仅内置基础层插件）。 */
export function filterActivePlugins(
  plugins: readonly PluginEntry[],
  options: { safeMode: boolean },
): PluginEntry[] {
  return plugins.filter(
    (plugin) =>
      plugin.enabled && (!options.safeMode || isSafeModePlugin(plugin.id)),
  );
}

/** 单个插件是否应被装载。 */
export function shouldLoadPlugin(entry: PluginEntry, safeMode: boolean): boolean {
  if (!entry.enabled) return false;
  return !safeMode || isSafeModePlugin(entry.id);
}
