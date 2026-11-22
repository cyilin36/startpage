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
import { DATA_NAV_IDENTIFIER, isBaseIdentifier } from '@shared';
import type { ConflictReport, IdentifierConflict } from '@shared';

/** 冲突检测所需的最小插件信息，便于核心运行时与单元测试复用。 */
export interface ConflictPluginInput {
  id: string;
  enabled: boolean;
  identifiers?: readonly string[];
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

/** 计算启用插件的标识冲突与 `data.nav` 写权归属。 */
export function detectConflicts(plugins: readonly ConflictPluginInput[]): ConflictReport {
  const identifierOwners = new Map<string, string[]>();
  const navClaimants: string[] = [];

  for (const plugin of plugins) {
    if (!plugin.enabled) continue;
    const identifiers = normalizeIdentifiers(plugin.identifiers);
    if (identifiers.length === 0) continue;
    if (identifiers.includes(DATA_NAV_IDENTIFIER)) navClaimants.push(plugin.id);
    for (const identifier of identifiers) {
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
    navClaimants,
    navWriteLockHolder: navClaimants.length > 0 ? navClaimants[navClaimants.length - 1] : null,
  };
}

/** 直接计算 `data.nav` 写权持有者；无启用声明者时为 null。 */
export function navWriteLockHolder(plugins: readonly ConflictPluginInput[]): string | null {
  const claimants = plugins.filter(
    (plugin) => plugin.enabled && normalizeIdentifiers(plugin.identifiers).includes(DATA_NAV_IDENTIFIER),
  );
  return claimants.length > 0 ? claimants[claimants.length - 1].id : null;
}

/** 列出启用且声明 `data.nav` 的插件 ID（按列表顺序）。 */
export function navClaimants(plugins: readonly ConflictPluginInput[]): string[] {
  return plugins
    .filter(
      (plugin) => plugin.enabled && normalizeIdentifiers(plugin.identifiers).includes(DATA_NAV_IDENTIFIER),
    )
    .map((plugin) => plugin.id);
}
