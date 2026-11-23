/**
 * 标识冲突检测与 `data.nav` 写权归属计算。
 *
 * 全部为纯函数：输入插件列表快照（按列表顺序，越小越靠前），输出冲突报告。
 * 规则见 docs/plugin-protocol.md 第 7 节：
 * - 仅启用中的插件参与；
 * - 标识按字符串严格相等比对，单插件内重复声明不算冲突；
 * - 基础标识由 `isBaseIdentifier` 标记；
 * - 启用且声明 `data.nav` 的插件按列表顺序排队，最后一个持有写入权。
 */
import { DATA_NAV_PERMISSION, SETTINGS_STYLE_PERMISSION, isBaseIdentifier } from '@shared';
import type { ConflictReport, IdentifierConflict } from '@shared';

/** 冲突检测所需的最小插件信息，便于核心运行时与单元测试复用。 */
export interface ConflictPluginInput {
  id: string;
  enabled: boolean;
  identifiers?: readonly string[];
  /** 已挂载的权限列表，如 `data.nav`。 */
  permissions?: readonly string[];
}

/** 归一化标识列表：去空白、忽略空串、同插件内去重并保持声明顺序。 */
export function normalizeIdentifiers(identifiers: readonly string[] | undefined): string[] {
  if (!identifiers) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of identifiers) {
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

/** 插件是否挂载了 `data.nav` 权限（兼容旧数据中写在 identifiers 里的写法）。 */
export function mountsNavPermission(plugin: ConflictPluginInput): boolean {
  const permissions = normalizeIdentifiers(plugin.permissions);
  if (permissions.includes(DATA_NAV_PERMISSION)) return true;
  return normalizeIdentifiers(plugin.identifiers).includes(DATA_NAV_PERMISSION);
}

/** 插件是否挂载了 `style.settings` 权限。 */
export function mountsSettingsStylePermission(plugin: ConflictPluginInput): boolean {
  return normalizeIdentifiers(plugin.permissions).includes(SETTINGS_STYLE_PERMISSION);
}

/** 区域标识：剔除历史数据中误写入 identifiers 的 `data.nav`。 */
function areaIdentifiers(plugin: ConflictPluginInput): string[] {
  return normalizeIdentifiers(plugin.identifiers).filter(
    (identifier) => identifier !== DATA_NAV_PERMISSION,
  );
}

/** 计算启用插件的区域标识冲突、`data.nav` 与 `style.settings` 权限写权归属。 */
export function detectConflicts(plugins: readonly ConflictPluginInput[]): ConflictReport {
  const identifierOwners = new Map<string, string[]>();
  const navMounters: string[] = [];
  const settingsStyleMounters: string[] = [];

  for (const plugin of plugins) {
    if (!plugin.enabled) continue;
    if (mountsNavPermission(plugin)) navMounters.push(plugin.id);
    if (mountsSettingsStylePermission(plugin)) settingsStyleMounters.push(plugin.id);
    for (const identifier of areaIdentifiers(plugin)) {
      const owners = identifierOwners.get(identifier);
      if (owners) owners.push(plugin.id);
      else identifierOwners.set(identifier, [plugin.id]);
    }
  }

  const conflicts: IdentifierConflict[] = [];
  for (const [identifier, pluginIds] of identifierOwners) {
    if (pluginIds.length < 2) continue;
    conflicts.push({ identifier, isBase: isBaseIdentifier(identifier), pluginIds: [...pluginIds] });
  }

  return {
    conflicts,
    navMounters,
    navWriteLockHolder: navMounters.length > 0 ? navMounters[navMounters.length - 1] : null,
    settingsStyleMounters,
    settingsStyleWriteLockHolder:
      settingsStyleMounters.length > 0
        ? settingsStyleMounters[settingsStyleMounters.length - 1]
        : null,
  };
}

/** 直接计算 `data.nav` 写权持有者；无启用挂载者时为 null。 */
export function navWriteLockHolder(plugins: readonly ConflictPluginInput[]): string | null {
  const mounters = plugins.filter((plugin) => plugin.enabled && mountsNavPermission(plugin));
  return mounters.length > 0 ? mounters[mounters.length - 1].id : null;
}

/** 列出启用且挂载 `data.nav` 权限的插件 ID（按列表顺序）。 */
export function navMounters(plugins: readonly ConflictPluginInput[]): string[] {
  return plugins
    .filter((plugin) => plugin.enabled && mountsNavPermission(plugin))
    .map((plugin) => plugin.id);
}

/** 列出启用且挂载 `style.settings` 权限的插件 ID（按列表顺序）。 */
export function settingsStyleMounters(plugins: readonly ConflictPluginInput[]): string[] {
  return plugins
    .filter((plugin) => plugin.enabled && mountsSettingsStylePermission(plugin))
    .map((plugin) => plugin.id);
}

/** 直接计算 `style.settings` 写权持有者；无启用挂载者时为 null。 */
export function settingsStyleWriteLockHolder(
  plugins: readonly ConflictPluginInput[],
): string | null {
  const mounters = settingsStyleMounters(plugins);
  return mounters.length > 0 ? mounters[mounters.length - 1] : null;
}
