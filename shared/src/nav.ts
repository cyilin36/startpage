import { LIMITS } from './constants';
import type { NavData, NavEnv, NavItem } from './types';
import { NAV_SCHEMA_VERSION } from './types';

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 允许作为导航地址的协议：仅 http 与 https，杜绝 javascript: 等注入。 */
export function isSafeHref(url: string): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.length > LIMITS.urlLength) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  return parsed.protocol === 'http:' || parsed.protocol === 'https:';
}

export function trimTo(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

function coerceVersion(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : NAV_SCHEMA_VERSION;
}

export function createDefaultNav(): NavData {
  return {
    version: NAV_SCHEMA_VERSION,
    activeEnv: 'lan',
    envs: [
      { id: 'lan', label: '内网' },
      { id: 'wan', label: '外网' },
    ],
    items: [],
  };
}

function normalizeEnvs(raw: unknown): NavEnv[] {
  const source = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const envs: NavEnv[] = [];
  for (const entry of source) {
    if (!isPlainObject(entry)) continue;
    const id = trimTo(entry.id, 64).toLowerCase();
    if (!id || seen.has(id)) continue;
    const label = trimTo(entry.label, 64) || id;
    seen.add(id);
    envs.push({ id, label });
  }
  return envs;
}

function normalizeItems(raw: unknown): NavItem[] {
  const source = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const items: NavItem[] = [];
  for (const entry of source) {
    if (!isPlainObject(entry)) continue;
    let id = trimTo(entry.id, 128);
    if (!id || seen.has(id)) id = nextNavItemId(items, seen);
    seen.add(id);
    const urls: Record<string, string> = {};
    if (isPlainObject(entry.urls)) {
      for (const [key, value] of Object.entries(entry.urls)) {
        const envId = key.trim().toLowerCase();
        if (!envId || typeof value !== 'string') continue;
        const url = value.trim();
        if (!isSafeHref(url)) continue;
        urls[envId] = url;
      }
    }
    items.push({
      id,
      name: trimTo(entry.name, LIMITS.nameLength) || '未命名站点',
      icon: trimTo(entry.icon, LIMITS.iconLength),
      urls,
    });
  }
  return items;
}

/**
 * 宽容归一化：用于展示与导入容错。丢弃非法字段，不抛异常。
 */
export function normalizeNavData(raw: unknown): NavData {
  if (!isPlainObject(raw)) return createDefaultNav();
  const envs = normalizeEnvs(raw.envs);
  const effectiveEnvs = envs.length > 0 ? envs : createDefaultNav().envs;
  const items = normalizeItems(raw.items);
  const activeEnv = trimTo(raw.activeEnv, 64).toLowerCase();
  const envIds = new Set(effectiveEnvs.map((env) => env.id));
  return {
    version: coerceVersion(raw.version),
    envs: effectiveEnvs,
    activeEnv: envIds.has(activeEnv) ? activeEnv : effectiveEnvs[0].id,
    items,
  };
}

export type NavValidationResult =
  | { ok: true; value: NavData }
  | { ok: false; errors: string[] };

/**
 * 严格校验：写入 `data.nav` 前由核心调用。除版本号与未知附加字段外，
 * 任何结构或取值问题都会导致写入被拒绝，避免脏数据进入持久层。
 */
export function validateNavData(raw: unknown): NavValidationResult {
  const errors: string[] = [];
  if (!isPlainObject(raw)) return { ok: false, errors: ['导航数据必须是对象'] };

  if (raw.version !== undefined && typeof raw.version !== 'number') {
    errors.push('version 必须是数字');
  }
  if (typeof raw.activeEnv !== 'string') errors.push('activeEnv 必须是字符串');

  if (!Array.isArray(raw.envs) || raw.envs.length === 0) {
    errors.push('envs 必须是非空数组');
  } else {
    const envIds = new Set<string>();
    raw.envs.forEach((env, index) => {
      if (!isPlainObject(env)) {
        errors.push(`envs[${index}] 必须是对象`);
        return;
      }
      if (typeof env.id !== 'string' || !env.id.trim()) errors.push(`envs[${index}].id 不能为空`);
      else if (envIds.has(env.id.trim().toLowerCase())) errors.push(`envs[${index}].id 重复`);
      else envIds.add(env.id.trim().toLowerCase());
      if (typeof env.label !== 'string' || !env.label.trim()) {
        errors.push(`envs[${index}].label 不能为空`);
      }
    });
    const activeEnv = typeof raw.activeEnv === 'string' ? raw.activeEnv.trim().toLowerCase() : '';
    if (activeEnv && !envIds.has(activeEnv)) errors.push('activeEnv 必须指向已有环境');
  }

  if (!Array.isArray(raw.items)) {
    errors.push('items 必须是数组');
  } else {
    const ids = new Set<string>();
    raw.items.forEach((item, index) => {
      if (!isPlainObject(item)) {
        errors.push(`items[${index}] 必须是对象`);
        return;
      }
      if (typeof item.id !== 'string' || !item.id.trim()) errors.push(`items[${index}].id 不能为空`);
      else if (ids.has(item.id.trim())) errors.push(`items[${index}].id 重复`);
      else ids.add(item.id.trim());
      if (typeof item.name !== 'string' || !item.name.trim()) {
        errors.push(`items[${index}].name 不能为空`);
      }
      if (typeof item.icon !== 'string') errors.push(`items[${index}].icon 必须是字符串`);
      if (!isPlainObject(item.urls)) {
        errors.push(`items[${index}].urls 必须是对象`);
      } else {
        for (const [envId, url] of Object.entries(item.urls)) {
          if (typeof url !== 'string') {
            errors.push(`items[${index}].urls.${envId} 必须是字符串`);
          } else if (url.trim() && !isSafeHref(url)) {
            errors.push(`items[${index}].urls.${envId} 不是合法的 http(s) 地址`);
          }
        }
      }
    });
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: normalizeNavData(raw) };
}

/** 站点在某环境下的可用地址；未配置时回退到第一个可用地址。 */
export function resolveNavUrl(
  item: NavItem,
  envId: string,
  envOrder: readonly string[] = [],
): string {
  const preferred = item.urls[envId];
  if (preferred) return preferred;
  const order = envOrder.length > 0 ? envOrder : Object.keys(item.urls);
  for (const id of order) {
    const url = item.urls[id];
    if (url) return url;
  }
  return '';
}

/** 当前环境的展示名。 */
export function navEnvLabel(nav: NavData, envId: string): string {
  return nav.envs.find((env) => env.id === envId)?.label ?? envId;
}

/** 从当前 `activeEnv` 出发，按环境顺序生成回退序列。 */
export function envFallbackOrder(nav: NavData): string[] {
  const ids = nav.envs.map((env) => env.id);
  const index = ids.indexOf(nav.activeEnv);
  if (index <= 0) return ids;
  return [ids[index], ...ids.slice(0, index), ...ids.slice(index + 1)];
}

/** 生成不与现有条目冲突的站点 ID。 */
export function nextNavItemId(items: readonly NavItem[], extra?: ReadonlySet<string>): string {
  const used = new Set(items.map((item) => item.id));
  if (extra) for (const id of extra) used.add(id);
  let index = items.length + 1;
  let id = `site-${index}`;
  while (used.has(id)) {
    index += 1;
    id = `site-${index}`;
  }
  return id;
}

/** 生成不与现有环境冲突的环境 ID。 */
export function nextEnvId(envs: readonly NavEnv[]): string {
  const used = new Set(envs.map((env) => env.id));
  let index = envs.length + 1;
  let id = `env-${index}`;
  while (used.has(id)) {
    index += 1;
    id = `env-${index}`;
  }
  return id;
}

/** 深拷贝导航数据。 */
export function cloneNavData(nav: NavData): NavData {
  return JSON.parse(JSON.stringify(nav)) as NavData;
}

/** @deprecated 请使用 `DATA_NAV_PERMISSION`；`data.nav` 是权限而非区域标识。 */
export const DATA_NAV_IDENTIFIER = 'data.nav';
