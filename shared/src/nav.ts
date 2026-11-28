import { LIMITS } from './constants';
import type { NavData, NavEnv, NavGroup, NavItem, NavOpenMode } from './types';
import { NAV_SCHEMA_VERSION, UNGROUPED_ID, UNGROUPED_NAME } from './types';

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNavOpenMode(value: unknown): value is NavOpenMode {
  return value === 'current' || value === 'new-tab';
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
    activeEnv: 'default',
    envs: [
      { id: 'default', label: '默认' },
      { id: 'lan', label: '内网' },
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

/** 仅允许选色器输出的 HEX / HEXA 值，避免将任意 CSS 写入卡片。 */
export function normalizeCardColor(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const color = raw.trim();
  return /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(color) ? color.toLowerCase() : undefined;
}

const inlineIconHeader = /^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,/i;

// 共享校验不依赖 DOM；识别文件格式，实际像素解码由浏览器上传流程完成。
function hasImageHeader(header: string, payload: string): boolean {
  const mime = header.toLowerCase().slice(5, -8);
  const bytes = atob(payload.slice(0, 32));
  switch (mime) {
    case 'image/png': return bytes.startsWith('\x89PNG\r\n\x1a\n') && bytes.slice(12, 16) === 'IHDR';
    case 'image/jpeg': return bytes.startsWith('\xff\xd8\xff');
    case 'image/gif': return bytes.startsWith('GIF87a') || bytes.startsWith('GIF89a');
    case 'image/webp': return bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP';
    case 'image/svg+xml': {
      const binary = atob(payload);
      const encoding = binary.startsWith('\xff\xfe') || binary.startsWith('<\0') ? 'utf-16le'
        : binary.startsWith('\xfe\xff') || binary.startsWith('\0<') ? 'utf-16be' : 'utf-8';
      const xml = new TextDecoder(encoding).decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
      // 跳过 XML 声明、注释及 DOCTYPE 后，文档元素必须是 SVG。
      return /^\s*(?:(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE\s+svg\b[^>\[]*(?:\[[\s\S]*?\]\s*)?>)\s*)*<svg(?=[\s/>])/.test(xml);
    }
    default: return false;
  }
}

export function navIconLengthLimit(value: string): number {
  const header = inlineIconHeader.exec(value);
  return header ? header[0].length + 4 * Math.ceil(LIMITS.navIconFileBytes / 3) : LIMITS.iconLength;
}

export function navIconError(value: string): string | undefined {
  const header = inlineIconHeader.exec(value);
  if (!header) return value.length > LIMITS.iconLength ? `图标名称或地址最多 ${LIMITS.iconLength} 个字符` : undefined;
  const sizeError = `图标文件不能超过 ${LIMITS.navIconFileBytes / 1024} KiB`;
  if (value.length > navIconLengthLimit(value)) return sizeError;
  const payload = value.slice(header[0].length);
  if (!payload || payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return '图标图片编码无效';
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  if (payload.length / 4 * 3 - padding > LIMITS.navIconFileBytes) return sizeError;
  return hasImageHeader(header[0], payload) ? undefined : '图标内容与图片格式不符';
}

/** 图片不能按字符串截断，否则导入的内容无法解码。 */
export function normalizeNavIcon(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const value = raw.trim();
  return navIconError(value) ? '' : value;
}

/** 共享解析规则：严格写入报告错误，导入则跳过损坏的分组。 */
function parseGroups(raw: unknown, errors?: string[]): NavGroup[] {
  const groups: NavGroup[] = [];
  if (raw === undefined) return groups;
  if (!Array.isArray(raw)) {
    errors?.push('groups 必须是数组');
    return groups;
  }
  const seen = new Set<string>();
  for (const [index, entry] of raw.entries()) {
    const id = isPlainObject(entry) && typeof entry.id === 'string' ? entry.id.trim() : '';
    const name = isPlainObject(entry) && typeof entry.name === 'string' ? entry.name.trim() : '';
    if (!id || id.length > 128 || seen.has(id)) {
      errors?.push(`groups[${index}].id 必须是唯一的非空字符串，最多 128 个字符`);
      continue;
    }
    if (id === UNGROUPED_ID) {
      if (name !== UNGROUPED_NAME) errors?.push(`groups[${index}].name 必须是「${UNGROUPED_NAME}」`);
    } else if (!name || name.length > LIMITS.nameLength) {
      errors?.push(`groups[${index}].name 必须是非空字符串，最多 ${LIMITS.nameLength} 个字符`);
      continue;
    }
    seen.add(id);
    groups.push({ id, name: id === UNGROUPED_ID ? UNGROUPED_NAME : name });
  }
  return groups;
}

function normalizeItems(raw: unknown, groupIds: ReadonlySet<string>): NavItem[] {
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
    const cardColor = normalizeCardColor(entry.cardColor);
    const groupId = typeof entry.groupId === 'string' ? entry.groupId.trim() : '';
    items.push({
      id,
      ...(groupId !== UNGROUPED_ID && groupIds.has(groupId) ? { groupId } : {}),
      ...(cardColor ? { cardColor } : {}),
      ...(isNavOpenMode(entry.openMode) ? { openMode: entry.openMode } : {}),
      name: trimTo(entry.name, LIMITS.nameLength) || '未命名站点',
      icon: normalizeNavIcon(entry.icon),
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
  const groups = parseGroups(raw.groups);
  const items = normalizeItems(raw.items, new Set(groups.map(group => group.id)));
  const activeEnv = trimTo(raw.activeEnv, 64).toLowerCase();
  const envIds = new Set(effectiveEnvs.map((env) => env.id));
  return {
    version: coerceVersion(raw.version),
    envs: effectiveEnvs,
    activeEnv: envIds.has(activeEnv) ? activeEnv : effectiveEnvs[0].id,
    ...(Array.isArray(raw.groups) ? { groups } : {}),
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

  const groupIds = new Set(parseGroups(raw.groups, errors).map(group => group.id));
  groupIds.add(UNGROUPED_ID);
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
      if (typeof item.icon !== 'string') {
        errors.push(`items[${index}].icon 必须是字符串`);
      } else {
        const issue = navIconError(item.icon.trim());
        if (issue) errors.push(`items[${index}].icon：${issue}`);
      }
      if (item.groupId !== undefined && (typeof item.groupId !== 'string' || !groupIds.has(item.groupId.trim()))) {
        errors.push(`items[${index}].groupId 必须指向已有分组`);
      }
      if (item.cardColor !== undefined && !normalizeCardColor(item.cardColor)) {
        errors.push(`items[${index}].cardColor 必须是 #RRGGBB 或 #RRGGBBAA 颜色`);
      }
      if (item.openMode !== undefined && !isNavOpenMode(item.openMode)) {
        errors.push(`items[${index}].openMode 必须是 current 或 new-tab`);
      }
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
