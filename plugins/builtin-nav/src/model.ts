/**
 * 导航插件的纯逻辑：视图配置归一化、导航数据编辑 reducer、环境回退、
 * 图标降级视图模型、本地会话环境覆盖与写权错误文案。
 *
 * 本模块不接触 DOM，便于在 node 环境下测试。
 */
import {
  cloneNavData,
  ENV_OVERRIDE_STORAGE_KEY,
  findBuiltin,
  isNavOpenMode,
  isSafeNavHref,
  nextEnvId,
  nextNavItemId,
  normalizeCardColor,
  navIconError,
  normalizeNavIcon,
  resolveIcon,
} from '@shared';
import type { NavData, NavItem, NavOpenMode, NavWriteResult, ResolvedIcon } from '@shared';
import type { StorageLike } from '../../_shared/dom';

export type { StorageLike };

/* ------------------------------------------------------------------ */
/* 通用归一化工具                                                      */
/* ------------------------------------------------------------------ */

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function asNumber(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

export function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/* ------------------------------------------------------------------ */
/* 视图配置                                                            */
/* ------------------------------------------------------------------ */

export interface ViewConfig {
  openMode: NavOpenMode;
  /** 是否显示站点名称。 */
  showNames: boolean;
  /** 图标尺寸（px）。 */
  iconSize: number;
  /** 固定列数；0 表示随宽度自适应。 */
  columns: number;
  /** 是否显示环境切换条。 */
  showEnvTabs: boolean;
  groupTitleColor: string;
  cardBackground: string;
  siteTextColor: string;
}

export const COLUMN_OPTIONS: readonly number[] = [0, 2, 3, 4, 5, 6];

export function createDefaultViewConfig(): ViewConfig {
  return {
    openMode: 'current',
    showNames: true, iconSize: 44, columns: 0, showEnvTabs: true,
    groupTitleColor: '#ffffff', cardBackground: '#19171d75', siteTextColor: '#ffffff',
  };
}

export function normalizeViewConfig(raw: unknown): ViewConfig {
  const defaults = createDefaultViewConfig();
  const source = asRecord(raw);
  const columns = Math.round(asNumber(source.columns, defaults.columns));
  return {
    openMode: isNavOpenMode(source.openMode) ? source.openMode : defaults.openMode,
    showNames: asBoolean(source.showNames, defaults.showNames),
    iconSize: Math.round(clamp(asNumber(source.iconSize, defaults.iconSize), 24, 72)),
    columns: COLUMN_OPTIONS.includes(columns) ? columns : defaults.columns,
    showEnvTabs: asBoolean(source.showEnvTabs, defaults.showEnvTabs),
    groupTitleColor: normalizeCardColor(source.groupTitleColor) ?? defaults.groupTitleColor,
    cardBackground: normalizeCardColor(source.cardBackground) ?? defaults.cardBackground,
    siteTextColor: normalizeCardColor(source.siteTextColor) ?? defaults.siteTextColor,
  };
}

/** 视图配置对应的 CSS 变量。 */
export function viewCssVars(view: ViewConfig): Record<string, string> {
  const iconSize = Math.round(clamp(view.iconSize, 24, 72));
  return {
    '--icon-size': `${iconSize}px`,
    '--columns': String(view.columns),
    '--group-title-color': view.groupTitleColor,
    '--card-background': view.cardBackground,
    '--site-text-color': view.siteTextColor,
  };
}

/* ------------------------------------------------------------------ */
/* 导航数据编辑 reducer                                                */
/* ------------------------------------------------------------------ */

export type NavMode = 'default' | 'lan';

export interface NavItemDraft {
  name: string;
  icon: string;
  cardColor?: string;
  openMode?: NavOpenMode | 'inherit';
  urls: Record<string, string>;
}

/** 过滤空值与不受支持的站点地址。 */
export function sanitizeUrls(raw: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  const source = asRecord(raw);
  for (const mode of ['default', 'lan'] as const) {
    const url = source[mode];
    if (typeof url === 'string' && isSafeNavHref(url)) result[mode] = url.trim();
  }
  return result;
}

/** 校验站点表单输入，返回错误列表；空列表表示可以写入。 */
export function validateItemDraft(draft: Partial<NavItemDraft>): string[] {
  const errors: string[] = [];
  const name = typeof draft.name === 'string' ? draft.name.trim() : '';
  if (!name) errors.push('站点名称不能为空');
  const icon = typeof draft.icon === 'string' ? draft.icon.trim() : '';
  const iconError = navIconError(icon);
  if (iconError) errors.push(iconError);
  if (draft.cardColor !== undefined && draft.cardColor !== '' && !normalizeCardColor(draft.cardColor)) {
    errors.push('卡片颜色必须是 #RRGGBB 或 #RRGGBBAA');
  }
  if (draft.openMode !== undefined && draft.openMode !== 'inherit' && !isNavOpenMode(draft.openMode)) {
    errors.push('站点打开方式无效');
  }
  for (const [envId, rawUrl] of Object.entries(draft.urls ?? {})) {
    const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!url) continue;
    if (!isSafeNavHref(url)) errors.push(`「${envId}」不是有效的网址或支持的应用链接`);
  }
  return errors;
}

/** 新增站点，返回新导航数据与新站点 ID。 */
export function createNavItem(
  nav: NavData,
  draft: NavItemDraft,
): { nav: NavData; itemId: string } {
  const next = cloneNavData(nav);
  const cardColor = normalizeCardColor(draft.cardColor);
  const item: NavItem = {
    ...(cardColor ? { cardColor } : {}),
    ...(isNavOpenMode(draft.openMode) ? { openMode: draft.openMode } : {}),
    id: nextNavItemId(next.items),
    name: asString(draft.name).trim() || '未命名站点',
    icon: normalizeNavIcon(draft.icon),
    urls: sanitizeUrls(draft.urls),
  };
  next.items.push(item);
  return { nav: next, itemId: item.id };
}

/** 更新已有站点；站点不存在时原样返回副本。 */
export function updateNavItem(nav: NavData, itemId: string, draft: NavItemDraft): NavData {
  const next = cloneNavData(nav);
  const item = next.items.find((entry) => entry.id === itemId);
  if (!item) return next;
  const name = asString(draft.name).trim();
  if (name) item.name = name;
  item.icon = normalizeNavIcon(draft.icon);
  if (draft.cardColor !== undefined) {
    const color = normalizeCardColor(draft.cardColor);
    if (color) item.cardColor = color;
    else if (draft.cardColor === '') delete item.cardColor;
  }
  if (draft.openMode === 'inherit') delete item.openMode;
  else if (isNavOpenMode(draft.openMode)) item.openMode = draft.openMode;
  // 表单仅编辑默认和内网地址；旧数据或其他插件的环境地址保持不变。
  for (const mode of ['default', 'lan'] as const) {
    if (!Object.hasOwn(draft.urls, mode)) continue;
    const url = draft.urls[mode];
    if (isSafeNavHref(url)) item.urls[mode] = url.trim();
    else delete item.urls[mode];
  }
  return next;
}

export function removeNavItem(nav: NavData, itemId: string): NavData {
  const next = cloneNavData(nav);
  next.items = next.items.filter((item) => item.id !== itemId);
  return next;
}

/** 上移 / 下移一位；越界时保持原顺序。 */
export function moveNavItem(nav: NavData, itemId: string, delta: -1 | 1): NavData {
  const next = cloneNavData(nav);
  const index = next.items.findIndex((item) => item.id === itemId);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= next.items.length) return next;
  const [item] = next.items.splice(index, 1);
  next.items.splice(target, 0, item);
  return next;
}

export function setActiveEnv(nav: NavData, envId: string): NavData {
  const next = cloneNavData(nav);
  if (next.envs.some((env) => env.id === envId)) next.activeEnv = envId;
  return next;
}

/** 新增环境，返回新导航数据与环境 ID。 */
export function addEnv(nav: NavData, label: string): { nav: NavData; envId: string } {
  const next = cloneNavData(nav);
  const envId = nextEnvId(next.envs);
  next.envs.push({ id: envId, label: asString(label).trim() || envId });
  return { nav: next, envId };
}

export function renameEnv(nav: NavData, envId: string, label: string): NavData {
  const next = cloneNavData(nav);
  const env = next.envs.find((entry) => entry.id === envId);
  const trimmed = asString(label).trim();
  if (env && trimmed) env.label = trimmed;
  return next;
}

/** 删除环境：同步清理各站点在该环境下的网址，并在必要时修正 activeEnv。 */
export function removeEnv(nav: NavData, envId: string): NavData {
  const next = cloneNavData(nav);
  if (next.envs.length <= 1) return next;
  next.envs = next.envs.filter((env) => env.id !== envId);
  for (const item of next.items) delete item.urls[envId];
  if (!next.envs.some((env) => env.id === next.activeEnv)) {
    next.activeEnv = next.envs[0]?.id ?? next.activeEnv;
  }
  return next;
}

export interface NavCardModel {
  id: string;
  name: string;
  icon: ResolvedIcon;
  cardColor?: string;
  openMode: NavOpenMode;
  /** 始终显示保存的默认网址，不受环境切换或回退影响。 */
  defaultUrl: string;
  /** 当前展示环境下可用的地址，空串表示不可点击。 */
  url: string;
  available: boolean;
  /** 若地址来自回退环境，记录该环境 ID。 */
  fallbackEnv: NavMode | null;
}

/** 生成导航卡片视图模型：环境回退与图标降级都在此处完成。 */
export function buildNavCards(
  nav: NavData,
  displayEnv: NavMode,
  defaultOpenMode: NavOpenMode = 'current',
): NavCardModel[] {
  const other = displayEnv === 'lan' ? 'default' : 'lan';
  return nav.items.map((item) => {
    const preferred = item.urls[displayEnv];
    const current = isSafeNavHref(preferred) ? preferred : '';
    const fallbackEnv = !current && isSafeNavHref(item.urls[other]) ? other : null;
    const url = current || (fallbackEnv ? item.urls[fallbackEnv] : '');
    return {
      id: item.id,
      name: item.name,
      icon: resolveIcon(item.icon, item.name),
      defaultUrl: item.urls.default ?? '',
      openMode: item.openMode ?? defaultOpenMode,
      ...(item.cardColor ? { cardColor: item.cardColor } : {}),
      url,
      available: Boolean(url),
      fallbackEnv,
    };
  });
}

/** 某环境网址输入框的回退提示。 */
export function fallbackHint(
  nav: NavData,
  urls: Record<string, string> | null | undefined,
  envId: string,
): string {
  const map = urls ?? {};
  if (map[envId]) return '';
  const fallback = nav.envs.find((env) => env.id !== envId && Boolean(map[env.id]));
  return fallback ? `留空则回退至「${fallback.label}」` : '留空则该站点不可点击';
}

/** 站点表单初始值。 */
export function draftFromItem(item: NavItem | undefined): NavItemDraft {
  return {
    name: item?.name ?? '',
    icon: item?.icon ?? '',
    ...(item?.cardColor ? { cardColor: item.cardColor } : {}),
    ...(item?.openMode ? { openMode: item.openMode } : {}),
    urls: { ...(item?.urls ?? {}) },
  };
}

/* ------------------------------------------------------------------ */
/* 环境会话覆盖（localStorage）                                        */
/* ------------------------------------------------------------------ */

/** 读取本地会话环境覆盖；数据损坏时返回 null。 */
export function readEnvOverride(storage: StorageLike | null | undefined): string | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(ENV_OVERRIDE_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'string') return parsed.trim() || null;
    const envId = asString(asRecord(parsed).envId).trim();
    return envId || null;
  } catch {
    // 兼容早期直接写入环境 ID 的裸字符串。
    const legacy = raw.trim();
    return /^[a-z0-9._-]+$/i.test(legacy) ? legacy : null;
  }
}

/** 写入 / 清除本地会话环境覆盖；写入失败（如隐私模式）静默忽略。 */
export function writeEnvOverride(
  storage: StorageLike | null | undefined,
  envId: string | null,
): void {
  if (!storage) return;
  try {
    if (!envId) {
      storage.removeItem?.(ENV_OVERRIDE_STORAGE_KEY);
      return;
    }
    storage.setItem(ENV_OVERRIDE_STORAGE_KEY, JSON.stringify({ envId }));
  } catch {
    /* localStorage 不可用时不影响展示。 */
  }
}

/** 本地覆盖仅在其环境仍存在时生效，否则回退到导航数据的 activeEnv。 */
export function resolveDisplayEnv(nav: NavData, override: string | null | undefined): string {
  if (override && nav.envs.some((env) => env.id === override)) return override;
  return nav.activeEnv;
}

/* ------------------------------------------------------------------ */
/* 写权与错误文案                                                      */
/* ------------------------------------------------------------------ */

/** 写权持有者的展示名称：内置插件用清单名称，其余直接展示 ID。 */
export function holderLabel(holderId: string | null | undefined): string {
  if (!holderId) return '其他插件';
  return findBuiltin(holderId)?.name ?? holderId;
}

/** `ctx.data.nav.write` 失败时的用户可读文案。 */
export function navWriteErrorMessage(
  result: NavWriteResult,
  holderId?: string | null,
): string {
  if (result.ok) return '';
  switch (result.reason) {
    case 'no-permission':
      return result.message ? `导航写入被拒绝：${result.message}` : '导航写入被拒绝：缺少 data.nav 权限';
    case 'no-write-lock':
      return `导航写入被拒绝：写权由「${holderLabel(holderId)}」持有`;
    case 'conflict':
      return result.message ?? '导航数据已被其他操作修改，请核对后重新保存';
    case 'invalid-data':
      return result.message
        ? `导航数据校验未通过：${result.message}`
        : '导航数据校验未通过';
    case 'network':
      return result.message ? `导航保存失败：${result.message}` : '导航保存失败：无法连接服务端';
    default:
      return '导航保存失败';
  }
}

/** 只读横幅文案。 */
export function readonlyBannerText(holderId: string | null | undefined): string {
  return `只读模式：导航写权由「${holderLabel(holderId)}」持有`;
}
