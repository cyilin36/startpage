/**
 * `data.nav` 写入判定（纯函数）。
 *
 * 任意已启用且声明 `data.nav` 权限的插件均可协作读写导航数据；
 * 写入前必须通过 `validateNavData` 校验。
 */
import { validateNavData } from '@shared';
import type { NavData } from '@shared';

export type NavWriteDecision =
  | { ok: true; nav: NavData }
  | { ok: false; reason: 'no-permission' | 'invalid-data'; message?: string };

/** 判断某插件是否拥有导航写入权限（兼容单个 ID 或挂载者列表）。 */
export function canWriteNav(
  pluginId: string | null | undefined,
  allowed: readonly string[] | string | null,
): boolean {
  if (typeof pluginId !== 'string' || pluginId.length === 0 || !allowed) return false;
  return Array.isArray(allowed) ? allowed.includes(pluginId) : pluginId === allowed;
}

/**
 * 判定一次导航写入：
 * 1. 未挂载 `data.nav` 权限的插件直接拒绝；
 * 2. 写入前校验结构，非法数据拒绝并给出原因。
 */
export function decideNavWrite(
  pluginId: string,
  allowed: readonly string[] | string | null,
  next: unknown,
): NavWriteDecision {
  if (!canWriteNav(pluginId, allowed)) {
    return { ok: false, reason: 'no-permission', message: '未声明 data.nav 权限' };
  }
  const validation = validateNavData(next);
  if (!validation.ok) {
    return { ok: false, reason: 'invalid-data', message: validation.errors.join('；') };
  }
  return { ok: true, nav: validation.value };
}
