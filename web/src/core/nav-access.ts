/**
 * `data.nav` 写入判定（纯函数）。
 *
 * 写权独占由核心判定：只有当前持有者可以写入，其余插件一律返回
 * `no-write-lock`；持有者写入前必须通过 `validateNavData` 严格校验。
 */
import { validateNavData } from '@shared';
import type { NavData } from '@shared';

export type NavWriteDecision =
  | { ok: true; nav: NavData }
  | { ok: false; reason: 'no-write-lock' | 'invalid-data'; message?: string };

/** 判断某插件是否持有写权。 */
export function canWriteNav(pluginId: string | null | undefined, holder: string | null): boolean {
  return typeof pluginId === 'string' && pluginId.length > 0 && pluginId === holder;
}

/**
 * 判定一次导航写入：
 * 1. 非持有者直接拒绝，不校验数据（避免用非法数据探测写权）；
 * 2. 持有者写入前严格校验，非法数据拒绝并给出原因。
 */
export function decideNavWrite(
  pluginId: string,
  holder: string | null,
  next: unknown,
): NavWriteDecision {
  if (!canWriteNav(pluginId, holder)) {
    return { ok: false, reason: 'no-write-lock' };
  }
  const validation = validateNavData(next);
  if (!validation.ok) {
    return { ok: false, reason: 'invalid-data', message: validation.errors.join('；') };
  }
  return { ok: true, nav: validation.value };
}
